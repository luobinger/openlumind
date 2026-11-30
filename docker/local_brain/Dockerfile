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
COPY sources/Devin-Desktop-0908/server/prompts /app/prompts
COPY sources/Devin-Desktop-0908/server/knowledge /app/knowledge

RUN mkdir -p /data/skills && chmod -R a+rwX /data
WORKDIR /app/local_brain_gateway
EXPOSE 8787
CMD ["python", "gateway.py"]
