"""Resolve the installation-wide Resend credential for server-side senders."""

import logging
import os
from typing import Any, Optional, Tuple


RESEND_API_KEY_ENV = "RESEND_API_KEY"
_RESEND_KEY_RPC = "msmall_resend_api_key"
logger = logging.getLogger(__name__)


def resolve_resend_api_key(supabase_client: Any = None) -> Tuple[Optional[str], Optional[str]]:
    if supabase_client is not None:
        try:
            key = supabase_client.rpc(_RESEND_KEY_RPC, {}).execute().data
            if isinstance(key, str) and key:
                return key, "msmall"
        except Exception as exc:
            # Keep pre-migration deployments working without logging credential data.
            if getattr(exc, "code", None) != "PGRST202" and not isinstance(exc, AttributeError):
                logger.warning("No se pudo consultar la clave de Resend en Supabase Vault.")

    key = os.getenv(RESEND_API_KEY_ENV, "").strip()
    return (key, "environment") if key else (None, None)


def store_resend_api_key(supabase_client: Any, api_key: str) -> None:
    supabase_client.rpc(_RESEND_KEY_RPC, {"new_key": api_key}).execute()
