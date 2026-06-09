from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="Angular + FastAPI demo")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:4200"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class Message(BaseModel):
    text: str


messages: list[Message] = [
    Message(text="Hello from FastAPI"),
    Message(text="Angular and FastAPI are talking"),
]


@app.get("/api/messages", response_model=list[Message])
def list_messages() -> list[Message]:
    return messages


@app.post("/api/messages", response_model=Message)
def add_message(message: Message) -> Message:
    messages.append(message)
    return message
