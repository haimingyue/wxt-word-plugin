"""Isolated smoke server. Use the project's real routes and dictionary, no login DB or AI calls."""
import re
import sys
from pathlib import Path
from types import SimpleNamespace
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from fastapi import FastAPI, Header, HTTPException
import uvicorn
from api.routes import ai
from api.routes.auth import get_current_user, get_optional_current_user
from api.deps import get_ai_service, get_db
from schemas.auth_schemas import LoginRequest, LoginResponse
from schemas.ai_schemas import AnalyzeSentenceResponse
from schemas.word_lookup_history_schemas import WordLookupBatch
from services.ecdict_lookup import _needs_rebuild, _db_path
from services.auth_service import build_captcha_svg

app = FastAPI()
events = []
page_requests = []
context_requests = []
user = SimpleNamespace(id="fixture", target_vocab_mode="coca_rank", target_vocab_value="10000")


def current(authorization: str = Header("")):
    if authorization != "Bearer fixture-token":
        raise HTTPException(401)
    return user


class FixtureAI:
    def resolve_word_context(self, word, sentence, target_start, mode, **_):
        assert sentence[target_start:target_start + len(word)] == word
        context_requests.append([word, mode])
        if word == "backdrop":
            return dict(context_meaning="背景", sentence_translation="古城为这场晚间音乐会提供了美丽的[[背景]]。",
                        source=mode, confidence="high", needs_review=False, highlight_available=True)
        return dict(context_meaning=f"{mode}-{target_start}", sentence_translation="这是[[测试]]。",
                    source=mode, confidence="high", needs_review=False, highlight_available=True)

    def analyze_sentence(self, sentence, **_):
        return AnalyzeSentenceResponse(
            original=sentence, chunks=[{"text": "The old city", "role": "主语"}],
            literalTranslation="古城", naturalTranslation="古城为这场晚间音乐会提供了美丽的背景。",
        )

    def translate_phrases_in_context(self, items, **_):
        return {(item["phrase"], item["sentence"]): {"translation": "短语释义"} for item in items}

    def translate_subtitles(self, items, **_):
        time.sleep(0.15 if len(items) == 1 else 0.35)
        return {"items": [{"id": item["id"], "text": "译文 " + item["text"]} for item in reversed(items)]}

    def translate_text(self, text, purpose, style="", **_):
        if purpose != "paragraph":
            return purpose + " 译文 " + text
        page_requests.append({"text": text, "style": style})
        if text == "You get by in everyday conversations.":
            return "你能应付日常对话。"
        if text == "You get by in everyday conversations. You can also ask for directions.":
            return "你能应付日常对话，也能向别人问路。"
        if text == "Please retry this paragraph." and sum(r["text"] == text for r in page_requests) == 1:
            raise HTTPException(status_code=503)
        if "Slow paragraph" in text:
            time.sleep(0.6)
        if "Retry once" in text and sum("Retry once" in r["text"] for r in page_requests) == 1:
            raise HTTPException(status_code=503)
        if "Broken batch" in text and "【P2】" in text:
            return "【P1】缺失的译文"
        if "【P2】" in text:
            samples = {
                "News": "新闻",
                "Read this short article.": "请读这篇短文。",
                "This is a single paragraph with many links.": "这一段里有不少链接。",
                "Repeated card": "重复出现的卡片",
                "Parent line": "上一级条目",
                "Nested line": "下一级条目",
                "Unit": "单元",
                "Visual notes": "视觉笔记",
                "This card has a long heading across a narrow space.": "这张卡片很窄，标题却很长。",
            }
            return re.sub(r"(【P[0-9]+】)([^\n]+)", lambda match: match[1] + samples.get(match[2], "段译 " + match[2]), text)
        return purpose + " 译文 " + text


@app.get("/fixture-context")
def context_log():
    return context_requests


@app.get("/fixture-page")
def page_log():
    return page_requests


@app.get("/auth/captcha")
def captcha():
    return dict(captcha_id="test", image=build_captcha_svg("1234"), expires_in_seconds=300)


@app.post("/auth/login", response_model=LoginResponse)
def login(body: LoginRequest):
    if body.captcha_id != "test" or body.captcha_code != "1234" or body.password != "fixture-only":
        raise HTTPException(403)
    return dict(access_token="fixture-token", expires_in=300, user={"id": user.id, "name": "测试用户"})


@app.post("/me/word-lookups")
def save(body: WordLookupBatch):
    events.extend(body.events)
    return {"event_ids": [event.event_id for event in body.events]}


@app.get("/fixture-events")
def history():
    return events


app.include_router(ai.router)
app.dependency_overrides[get_db] = lambda: None
app.dependency_overrides[get_current_user] = current
app.dependency_overrides[get_optional_current_user] = current
app.dependency_overrides[get_ai_service] = FixtureAI

if __name__ == "__main__":
    assert not _needs_rebuild(_db_path()), "The local test requires an existing Book Club dictionary index"
    uvicorn.run(app, host="127.0.0.1", port=8000, log_level="warning")
