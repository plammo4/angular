from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class UserCreate(BaseModel):
    email: EmailStr = Field(max_length=255)
    password: str = Field(min_length=6, max_length=128)


class UserLogin(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


class NoteCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    body_md: str = Field(default="", max_length=1_000_000)
    tags: list[str] = Field(default_factory=list)


class NoteUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    body_md: str = Field(default="", max_length=1_000_000)
    tags: list[str] = Field(default_factory=list)


class NoteSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    updated_at: datetime


class NoteOut(BaseModel):
    id: int
    title: str
    body_md: str
    created_at: datetime
    updated_at: datetime
    tags: list[str]


class ImageOut(BaseModel):
    id: int
    url: str


class TagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=50)


class TagOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
