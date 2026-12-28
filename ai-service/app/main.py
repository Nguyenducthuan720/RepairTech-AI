import os
import secrets
from contextlib import asynccontextmanager

from fastapi import FastAPI, Header, HTTPException

from .rag import (
    BuildRequest,
    rank_builds,
    CompareQuotationsRequest,
    DiagnoseRequest,
    EmbedRequest,
    IntentRequest,
    Question,
    analyze_quotations_deterministic,
    configured,
    detect_user_intent,
    diagnose,
    embed_texts,
    gemini_client,
)


@asynccontextmanager
async def lifespan(_app):
    # Prepare the client now, so the first customer does not wait for it.
    if os.getenv("GEMINI_API_KEY"):
        gemini_client(os.environ["GEMINI_API_KEY"], 11000)
    yield


app = FastAPI(title="RepairTech AI", version="0.3.0", lifespan=lifespan)


def _verify_token(x_service_token: str) -> None:
    expected = os.getenv("AI_INTERNAL_TOKEN")
    if not expected:
        raise HTTPException(503, "Dịch vụ AI chưa được cấu hình")
    if not secrets.compare_digest(x_service_token, expected):
        raise HTTPException(401, "Unauthorized")


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "ragConfigured": configured()}


@app.post("/internal/analyze")
def analyze_question(question: Question, x_service_token: str = Header(default="")) -> dict:
    _verify_token(x_service_token)
    try:
        return diagnose(DiagnoseRequest(device_model=question.device_model,
            messages=[{"sender":"user","content":question.symptoms}]))
    except Exception as exc:
        raise HTTPException(503, "Chưa thể phân tích có căn cứ") from exc


@app.post("/internal/diagnose")
def diagnose_conversation(req: DiagnoseRequest, x_service_token: str = Header(default="")) -> dict:
    _verify_token(x_service_token)
    try:
        return diagnose(req)
    except Exception as exc:
        raise HTTPException(503, "Chưa thể phân tích hội thoại có căn cứ") from exc


@app.post("/internal/pc-build")
def pc_build(req: BuildRequest, x_service_token: str = Header(default="")) -> dict:
    _verify_token(x_service_token)
    return rank_builds(req)


@app.post("/internal/embed")
def embed_batch(req: EmbedRequest, x_service_token: str = Header(default="")) -> dict:
    _verify_token(x_service_token)
    if not os.getenv("GEMINI_API_KEY") or not os.getenv("GEMINI_EMBEDDING_MODEL"):
        raise HTTPException(503, "Cần cấu hình GEMINI_API_KEY và GEMINI_EMBEDDING_MODEL")
    try:
        return embed_texts(req.texts)
    except Exception as exc:
        raise HTTPException(503, "Không thể tạo embedding") from exc


@app.post("/internal/compare-quotations")
def compare_quotations(req: CompareQuotationsRequest, x_service_token: str = Header(default="")) -> dict:
    _verify_token(x_service_token)
    return analyze_quotations_deterministic(req)


@app.post("/internal/intent")
def classify_intent(payload: IntentRequest, x_service_token: str = Header(default="")) -> dict:
    _verify_token(x_service_token)
    return {"intent": detect_user_intent(payload.text)}
