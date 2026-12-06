import hashlib
import json

from fastapi import APIRouter, HTTPException, Request, Response

from app.crypto import decrypt_password_item, derive_key, encrypt_password_item
from app.models import PasswordDelete
from app.storage import read_passwords_file, save_passwords_file

router = APIRouter(prefix="/api")


def revision(items):
    snapshot = json.dumps(items, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return '"' + hashlib.sha256(snapshot).hexdigest() + '"'


def read_vault(request):
    key = request.headers.get("X-Encrypt-Key")
    if request.headers.get("X-Key-Encoding") == "hex":
        try:
            key = bytes.fromhex(key or "").decode("utf-8")
        except ValueError:
            raise HTTPException(400, "Неверный формат ключа") from None
    if not key:
        raise HTTPException(400, "Введите мастер-ключ")
    try:
        items = read_passwords_file()
    except (OSError, ValueError):
        raise HTTPException(500, "Не удалось прочитать хранилище") from None

    secret = derive_key(key)
    try:
        decrypted = [decrypt_password_item(secret, item) for item in items]
    except (ValueError, TypeError):
        raise HTTPException(400, "Неверный ключ или поврежденные записи") from None
    if request.headers.get("If-Match", revision(items)) != revision(items):
        raise HTTPException(409, "Список изменился. Обновите его и повторите действие.")
    return secret, items, decrypted


def encrypt_item(key, item):
    try:
        return encrypt_password_item(key, item)
    except (TypeError, AttributeError, ValueError):
        raise HTTPException(400, "Поля записи должны быть текстовыми") from None


def save(items):
    try:
        save_passwords_file(items)
    except OSError:
        raise HTTPException(500, "Не удалось сохранить хранилище") from None
    return {"count": len(items)}


@router.get("/passwords")
async def get_passwords(request: Request, response: Response):
    _, items, decrypted = read_vault(request)
    response.headers["ETag"] = revision(items)
    return decrypted


@router.post("/passwords")
@router.post("/passwords/import")
async def replace_passwords(data: list[dict], request: Request):
    key, _, _ = read_vault(request)
    return save([encrypt_item(key, item) for item in data])


@router.post("/passwords/item")
async def save_password_item(data: dict, request: Request):
    key, items, _ = read_vault(request)
    index = data.pop("_index", None)
    if index is None:
        items.append(encrypt_item(key, data))
    elif type(index) is int and 0 <= index < len(items):
        items[index] = encrypt_item(key, data)
    else:
        raise HTTPException(400, "Некорректный номер записи")
    return save(items)


@router.delete("/passwords")
async def delete_password(data: PasswordDelete, request: Request):
    _, items, _ = read_vault(request)
    if not 0 <= data.index < len(items):
        raise HTTPException(400, "Некорректный номер записи")
    items.pop(data.index)
    return save(items)
