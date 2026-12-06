from pydantic import BaseModel


class PasswordDelete(BaseModel):
    index: int
