import json
import os

from app.config import PASSWORDS_JSON


def read_passwords_file() -> list[dict]:
    try:
        with PASSWORDS_JSON.open(encoding="utf-8") as file:
            data = json.load(file)
    except FileNotFoundError:
        return []
    if not isinstance(data, list) or not all(isinstance(item, dict) for item in data):
        raise ValueError("Invalid vault format")
    return data


def save_passwords_file(data: list[dict]) -> None:
    temporary = PASSWORDS_JSON.with_suffix(".json.tmp")
    try:
        with temporary.open("w", encoding="utf-8") as file:
            json.dump(data, file, indent=2, ensure_ascii=False)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, PASSWORDS_JSON)
    finally:
        temporary.unlink(missing_ok=True)
