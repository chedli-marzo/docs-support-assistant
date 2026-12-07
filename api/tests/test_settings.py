import pytest
from pydantic import ValidationError

from app.settings import Settings

# Short on purpose: pydantic truncates input values over 50 characters in error
# text, which could hide a leak from the AC4 check below.
FAKE_KEY = "test-key-not-real"
MODEL = "gemini-3.8-flash"
VARIABLES = ("GEMINI_API_KEY", "GEMINI_MODEL")


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch):
    for name in VARIABLES:
        monkeypatch.delenv(name, raising=False)


# AC3
def test_settings_read_key_and_model_from_env_file(tmp_path):
    env_file = tmp_path / ".env"
    env_file.write_text(f"GEMINI_API_KEY={FAKE_KEY}\nGEMINI_MODEL={MODEL}\n")

    settings = Settings(_env_file=env_file)

    assert settings.gemini_api_key.get_secret_value() == FAKE_KEY
    assert settings.gemini_model == MODEL


# AC3: loads from the environment this time, so both sources are covered.
def test_settings_string_hides_api_key(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", FAKE_KEY)
    monkeypatch.setenv("GEMINI_MODEL", MODEL)

    settings = Settings(_env_file=None)

    assert settings.gemini_api_key.get_secret_value() == FAKE_KEY
    assert FAKE_KEY not in str(settings)
    assert FAKE_KEY not in repr(settings)


# AC4
@pytest.mark.parametrize("missing", VARIABLES)
def test_settings_fail_naming_missing_variable(monkeypatch, missing):
    present = {"GEMINI_API_KEY": FAKE_KEY, "GEMINI_MODEL": MODEL}
    del present[missing]
    for name, value in present.items():
        monkeypatch.setenv(name, value)

    with pytest.raises(ValidationError) as error:
        Settings(_env_file=None)

    message = str(error.value)
    assert missing.lower() in message.lower()
    assert FAKE_KEY not in message
