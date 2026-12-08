import asyncio
from types import SimpleNamespace
from unittest.mock import MagicMock

import httpx
import pytest
from supabase_auth.errors import AuthApiError

import main


TARGET_ID = "00000000-0000-4000-8000-000000000002"
PASSWORD = "NuevaClave123!"
PATH = f"/api/v1/admin/users/{TARGET_ID}/password"


def submit_password(password=PASSWORD):
    async def request():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=main.app),
            base_url="http://testserver",
        ) as client:
            return await client.put(
                PATH,
                json={"password": password},
                headers={"Authorization": "Bearer test-session"},
            )
    return asyncio.run(request())


@pytest.fixture
def password_api(monkeypatch):
    provider = MagicMock()
    provider.auth.get_user.return_value = SimpleNamespace(
        user=SimpleNamespace(id="actor", app_metadata={})
    )
    actor = {"id": "actor", "email": "actor@example.test", "user_metadata": {"role": "admin"}}
    target = {"id": TARGET_ID, "app_metadata": {}}
    provider.auth.admin.get_user_by_id.side_effect = lambda uid: {
        "user": actor if uid == "actor" else target,
    }

    tables = {}
    for name in ("profiles", "profile_role_assignments", "app_roles", "app_role_permissions", "system_audit_logs"):
        table = MagicMock()
        table.select.return_value = table
        table.eq.return_value = table
        table.maybe_single.return_value = table
        table.execute.return_value.data = None
        tables[name] = table
    provider.table.side_effect = tables.__getitem__
    profile = {"role": "admin"}
    tables["profiles"].execute.return_value.data = profile
    monkeypatch.setattr(main, "supabase", provider)
    return provider, profile, target, tables


def test_admin_changes_only_the_selected_users_password(password_api):
    provider, _, _, tables = password_api
    response = submit_password()

    assert response.status_code == 200
    provider.auth.admin.update_user_by_id.assert_called_once_with(TARGET_ID, {"password": PASSWORD})
    audit = tables["system_audit_logs"].insert.call_args.args[0]
    assert audit["usuario_id"] == "actor"
    assert audit["accion"] == "USER_PASSWORD_CHANGED"
    assert audit["metadata"]["target_user_id"] == TARGET_ID
    assert PASSWORD not in str(audit)
    assert PASSWORD not in response.text


def test_user_edit_permission_and_auth_metadata_do_not_grant_admin(password_api):
    provider, profile, _, tables = password_api
    profile["role"] = "auditor"
    tables["profile_role_assignments"].execute.return_value.data = {
        "role_id": "editor-role",
    }
    tables["app_roles"].execute.return_value.data = {
        "key": "editor",
    }
    tables["app_role_permissions"].execute.return_value.data = [
        {"module_key": "users", "can_update": True},
    ]
    response = submit_password()

    assert response.status_code == 403
    provider.auth.admin.update_user_by_id.assert_not_called()


def test_admin_claim_in_user_metadata_does_not_grant_admin_without_rbac_assignment(password_api):
    provider, profile, _, _ = password_api
    profile["role"] = "auditor"

    assert submit_password().status_code == 403
    provider.auth.admin.update_user_by_id.assert_not_called()


def test_admin_cannot_change_a_portal_account_password_in_user_management(password_api):
    provider, _, target, _ = password_api
    target["app_metadata"]["portal_client"] = True

    assert submit_password().status_code == 403
    provider.auth.admin.update_user_by_id.assert_not_called()


def test_short_password_is_rejected_before_writing_to_auth(password_api):
    provider, _, _, _ = password_api

    assert submit_password("corta").status_code == 400
    provider.auth.admin.update_user_by_id.assert_not_called()


def test_auth_error_does_not_expose_credentials_or_audit_success(password_api, caplog):
    provider, _, _, tables = password_api
    provider.auth.admin.update_user_by_id.side_effect = AuthApiError(PASSWORD, 400, "same_password")

    response = submit_password()

    assert response.status_code == 400
    assert PASSWORD not in response.text
    assert PASSWORD not in caplog.text
    tables["system_audit_logs"].insert.assert_not_called()
