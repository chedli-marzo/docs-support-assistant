from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # hide_input_in_errors: without it, a missing GEMINI_MODEL error prints the raw key.
    model_config = SettingsConfigDict(env_file=".env", hide_input_in_errors=True)

    gemini_api_key: SecretStr
    gemini_model: str
