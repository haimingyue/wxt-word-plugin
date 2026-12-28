"""Isolated smoke server. Use the project's real routes and dictionary, no login DB or AI calls."""
import json
import re
import sys
from pathlib import Path
from types import SimpleNamespace
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
import uvicorn
from api.routes import ai
from api.routes.auth import get_current_user, get_optional_current_user
from api.deps import get_ai_service, get_db
from schemas.auth_schemas import LoginRequest, LoginResponse
from schemas.sms_auth_schemas import (
    SmsAuthenticatedResponse, SmsCompleteRequest, SmsConfigResponse, SmsStartRequest,
    SmsStartResponse, SmsUnboundResponse,
)
from schemas.ai_schemas import AnalyzeSentenceResponse
from schemas.word_lookup_history_schemas import WordLookupBatch
from services.ecdict_lookup import _needs_rebuild, _db_path
from services.auth_service import build_captcha_svg

app = FastAPI()
events = []
page_requests = []
context_requests = []
direct_requests = []
user = SimpleNamespace(id="fixture", target_vocab_mode="coca_rank", target_vocab_value="10000")


def current(authorization: str = Header("")):
    if authorization != "Bearer fixture-token":
        raise HTTPException(401)
    return user


@app.get("/fixture-direct")
def fixture_direct():
    return direct_requests


@app.post("/gateway/v1/chat/completions")
def direct_chat(body: dict, authorization: str = Header("")):
    if authorization != "Bearer fixture-custom":
        # Deliberately echo the fake credential to exercise error sanitization.
        return JSONResponse({"error": {"message": f"Invalid key: {authorization}"}}, status_code=401)
    messages = body["messages"]
    prompt = messages[-1]["content"]
    model = body.get("model")
    text = prompt.split("\n\n正文\n")[-1]
    parts = re.findall(r"【P\d+】", text)
    direct_requests.append([model, len(parts) or 1])
    if model == "empty-credit":
        return JSONResponse({"error": {"code": "insufficient_quota"}}, status_code=429)
    if model == "partial" and "Story number 7." in text:
        raise HTTPException(400, "Model rejected")
    if model not in ("fixture/model", "partial"):
        raise HTTPException(400, "Unexpected model")
    if messages == [{"role": "user", "content": "Reply only: OK"}]:
        result = "OK"
    elif "Story number" in text:
        result = "\n".join(part + "这是故事的一个片段。" for part in parts)
    elif "I run and run into a friend" in text:
        result = "偶遇"
    elif "dictionary_meanings" in text:
        data = json.loads(text)
        assert data["before"] == "😀 I run and " and data["target"] == "run"
        assert data["after"] == " into a friend every day." and data["dictionary_meanings"]
        assert "依据" in messages[0]["content"]
        result = "释义：偶遇\n依据：第二个 run 与 into a friend 搭配，表示偶然遇见朋友。"
    elif "The last train arrived." in text:
        result = "末班车到了。我们一起走回家。"
    elif "Custom word." in prompt:
        result = "直连释义"
    elif "【P1】First page.\n【P2】Next page." in prompt:
        result = "【P1】直连第一页\n【P2】直连下一页"
    elif "Custom caption." in prompt:
        result = '{"items":[{"id":"cue","text":"直连字幕"}]}'
    elif prompt == "Custom sentence.":
        result = "直连整句"
    elif prompt == "Custom analysis.":
        result = '{"segments":[],"notes":[],"translation":"直连解析"}'
    elif "We get by." in prompt:
        result = '{"is_phrase":true,"phrase":"get by","meaning":"直连短语"}'
    else:
        raise HTTPException(400, "Unexpected chat prompt")
    return {"choices": [{"message": {"role": "assistant", "content": result}, "finish_reason": "stop"}]}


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
        sample = {
            "Let's start with an idea atlas.": "我们从一张想法地图开始。",
            "What happens when you explore a new topic?": "探索一个新话题时，你会怎么做？",
            "First, focus on the main ideas.": "先把注意力放在核心观点上。",
            "You can use a different color and shape for each idea.": "你可以用不同的颜色和形状来标记每个想法。",
            "Then connect the ideas to each other.": "然后把这些想法联系起来。",
            "What patterns do you see?": "你发现了什么规律？",
            "Try making a map of your own.": "试着画一张自己的地图吧。",
        }
        return {"items": [{"id": item["id"], "text": sample.get(item["text"], "译文 " + item["text"])} for item in reversed(items)]}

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


membership = {"tier": "vip"}


@app.post("/fixture-membership")
def set_membership(tier: str):
    assert tier in ("free", "vip", "svip", "offline", "other")
    membership["tier"] = tier
    return membership


@app.get("/auth/me")
def me(authorization: str = Header("")):
    user_id = current(authorization).id
    tier = membership["tier"]
    if tier == "offline":
        raise HTTPException(503)
    if tier == "other":
        user_id, tier = "second", "svip"
    return dict(id=user_id, name="测试用户", email=None,
                membership={"active": tier != "free", "tier": tier if tier != "free" else None})


sms = {"enabled": True, "attempt": 0}


@app.post("/fixture-sms")
def toggle_sms(enabled: bool):
    sms["enabled"] = enabled
    return sms


@app.get("/auth/wechat/config")
def wechat_unavailable():
    return {"enabled": False}


@app.get("/auth/sms/config", response_model=SmsConfigResponse)
def sms_config():
    return dict(enabled=sms["enabled"], registration_enabled=sms["enabled"])


@app.post("/auth/sms/start", response_model=SmsStartResponse)
def start_sms(body: SmsStartRequest):
    assert sms["enabled"] and body.purpose == "access"
    if body.phone == "13800000002":
        raise HTTPException(429, "短信发送过于频繁", headers={"Retry-After": "5"})
    assert body.phone == "13800000001"
    sms["attempt"] += 1
    return dict(attempt_id=f"{sms['attempt']:048x}", expires_in=60, resend_after=1)


@app.post("/auth/sms/complete", response_model=SmsAuthenticatedResponse | SmsUnboundResponse)
def complete_sms(body: SmsCompleteRequest):
    assert sms["enabled"] and body.attempt_id == f"{sms['attempt']:048x}"
    if body.code == "000000":
        return SmsUnboundResponse(phone_proof="fixture-only", expires_in=600)
    if body.code == "123456":
        raise HTTPException(409, "验证码已失效，请重新发送")
    if body.code != "652013":
        raise HTTPException(403, "短信验证码不正确")
    return SmsAuthenticatedResponse(access_token="fixture-token", expires_in=300,
                                    user={"id": user.id, "name": "测试用户", "email": None})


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
