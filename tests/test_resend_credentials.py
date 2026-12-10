import asyncio
from io import BytesIO
from types import SimpleNamespace

import httpx

import main
from services.resend_credentials import resolve_resend_api_key


class FakeVault:
    def __init__(self):
        self.key = None
        self.unavailable = False

    def rpc(self, name, args):
        assert name == "msmall_resend_api_key"
        return SimpleNamespace(execute=lambda: self._execute(args))

    def _execute(self, args):
        if self.unavailable:
            raise RuntimeError("Vault unavailable")
        if "new_key" in args:
            self.key = args["new_key"]
            return SimpleNamespace(data=None)
        return SimpleNamespace(data=self.key)


def test_vault_key_takes_precedence_over_environment(monkeypatch):
    vault = FakeVault()
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    assert resolve_resend_api_key(vault) == (None, None)
    monkeypatch.setenv("RESEND_API_KEY", "re_environment")
    assert resolve_resend_api_key(vault) == ("re_environment", "environment")

    vault.key = "re_saved"
    assert resolve_resend_api_key(vault) == ("re_saved", "msmall")
    vault.unavailable = True
    assert resolve_resend_api_key(vault) == ("re_environment", "environment")


def test_admin_can_rotate_key_without_receiving_secret(monkeypatch):
    vault = FakeVault()
    monkeypatch.setattr(main, "supabase", vault)
    monkeypatch.setattr(main, "_resolve_resend_sender_config", lambda: {
        "from_email": "notificaciones@mercasend.net",
        "from_name": "MercaSend",
    })

    role_checks = []

    def access_context(user_id, *, trusted_roles_only=False):
        role_checks.append(trusted_roles_only)
        return {"role": user_id, "legacy_role": user_id}

    monkeypatch.setattr(main, "_get_access_context_sync", access_context)
    monkeypatch.setenv("RESEND_API_KEY", "re_environment")

    def send_to_resend(request, *, timeout):
        assert request.full_url == "https://api.resend.com/emails"
        assert request.get_header("Authorization") == "Bearer re_second_example"
        return BytesIO(b'{"id": "test-send-id"}')

    monkeypatch.setattr(main.urllib.request, "urlopen", send_to_resend)

    async def exercise():
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            url = "/api/v1/admin/messaging/resend/api-key"
            key = "re_first_example"
            assert (await client.put(url, json={"api_key": key})).status_code in {401, 403}

            async def current_user():
                return role

            main.app.dependency_overrides[main.get_current_user_id] = current_user
            try:
                role = "auditor"
                assert (await client.put(url, json={"api_key": key})).status_code == 403
                assert vault.key is None

                role = "admin"
                bad_key = "re_invalid example"
                invalid = await client.put(url, json={"api_key": bad_key})
                assert invalid.status_code == 400
                assert bad_key not in invalid.text
                assert vault.key is None

                for key in ("re_first_example", "re_second_example"):
                    saved = await client.put(url, json={"api_key": key})
                    assert saved.status_code == 200
                    assert saved.json()["configured"] is True
                    assert saved.json()["api_key_source"] == "msmall"
                    assert key not in saved.text
                    assert vault.key == key

                assert role_checks == [True] * 4

                sent = await client.post(
                    "/api/v1/admin/messaging/resend/test",
                    json={"to": "recipient@example.com"},
                )
                assert sent.status_code == 200
                assert sent.json()["id"] == "test-send-id"

                vault.unavailable = True
                failed = await client.put(url, json={"api_key": "re_unsaved_example"})
                assert failed.status_code == 503
                assert "re_unsaved_example" not in failed.text
                assert vault.key == "re_second_example"
            finally:
                main.app.dependency_overrides.pop(main.get_current_user_id, None)

    asyncio.run(exercise())
