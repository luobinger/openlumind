FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PROMPTS_DIR=/app/prompts \
    KNOWLEDGE_DIR=/app/knowledge \
    GATEWAY_TRUST_ENV=0 \
    PORT=8787 \
    OPENLUMIND_APPDATA=/data \
    OPENLUMIND_SKILLS_DIR=/data/skills

WORKDIR /app
COPY local_brain_gateway/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY local_brain_gateway /app/local_brain_gateway
COPY recon/mse /app/recon/mse
# gateway.py sys.path-inserts ../recon/protocol for protocol_wire/_nonstream;
# missing this copy made the container 500 on every /v1/chat/completions.
COPY recon/protocol/protocol_wire.py recon/protocol/protocol_anthropic.py \
     recon/protocol/protocol_anthropic_decoder.py recon/protocol/protocol_xai.py \
     recon/protocol/protocol_xai_decoder.py recon/protocol/protocol_nonstream.py \
     /app/recon/protocol/
COPY sources/Devin-Desktop-0908/server/prompts /app/prompts
# v3 prompt graph (0.14.31): the gateway assembles from product/server/prompts (144 tools +
# v3 prompt_graph). Copied to /app/server/prompts so prompt_graph_v3.py's default path
# (/app/local_brain_gateway/../server/prompts) resolves inside the container.
COPY server/prompts /app/server/prompts
# Knowledge: 用权威 server 知识集（26 域），不是 0908 的 65 篇旧快照——后者缺 4 篇较新的
# michael-design，更缺云端已抓回、原先运行时完全没接的 mrdayone 手册(120 主题)与 office
# 三域模板目录。内容由 product/scripts/import_cloud_knowledge.py 物化进 server/knowledge。
COPY server/knowledge /app/knowledge

RUN mkdir -p /data/skills && chmod -R a+rwX /data
WORKDIR /app/local_brain_gateway
EXPOSE 8787
CMD ["python", "gateway.py"]
