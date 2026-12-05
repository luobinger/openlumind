FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    GATEWAY_TRUST_ENV=0 \
    HOST=0.0.0.0 \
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
# Match the source layout so brain.py picks the same resources in both runtimes:
# v2 under local_brain_gateway/legacy_resources, v3 and canonical knowledge under server/.
COPY server/prompts /app/server/prompts
COPY server/knowledge /app/server/knowledge

RUN useradd --system --uid 10001 --no-create-home openlumind \
    && mkdir -p /data/skills \
    && chown -R openlumind:openlumind /data \
    && chmod 0700 /data /data/skills
USER openlumind
WORKDIR /app/local_brain_gateway
EXPOSE 8787
CMD ["python", "gateway.py"]
