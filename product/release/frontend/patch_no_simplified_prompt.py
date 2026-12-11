#!/usr/bin/env python3
"""取消「简化提示词」降级：两种连接方式下提示词与工具注入必须一致。

背景（2026-12-11 用户拍板）：出货主 bundle 里有两条会让自定义模型会话
拿简化提示词的路径——
  1) 登录标记：配置装配处（O0 内）与 P0n 内把 `localAssemble` 设为
     `!!localStorage.getItem('michael_token')`。`Ws(cfg)` 只在
     localAssemble 为真时才先经本机网关 /api/ide/assemble 装配全量
     提示词与工具。运行时登出/令牌失效三处会 removeItem('michael_token')，
     之后标记变假 → 不装配 → 简化提示词（signedOut 文案）。启动期
     bootstrap 会重种 token 使该门短路，但运行期登出窗口内真实生效。
  2) 装配失败回退：`_0x34266e()` 把未装配的原始 messages/tools 直接发
     出去（fellBack「先用简化版发出去」）；且失败后置退避时间戳，
     退避期内调用点直接 `_0x34266e()` 跳过装配。

本 patch 的行为（发布期字面替换，幂等，--check 只验）：
  - 主 bundle：两处 localAssemble 赋值恒真化（`!0`），signedOut 简化
    分支不可达；Ws() 判据不变，装配路径照常。登出清除 token 的三处
    不动（恒真化后与装配无关，回归面最小）。
  - 主 bundle：`_0x34266e` 定义改为空操作，`_0x1d8392` 失败回调不再
    调用它（只 notify 后返回），退避站点的「退避期内直接走回退」拦截
    整段删除——装配失败时本步不发请求、绝不裸发简化版，每步都先尝试
    装配。退避戳的写入与 platformDirect 的 directIsDown 短路保留
    （那是平台直连出口的既有可用性机制，不在本任务范围）。
  - i18n chunk：对话框两条「没登录时只有简化提示词」尾巴（8 语）删除；
    fellBack/signedOut/ultracode.unavailable 三条文案（zh/en/ja）改成
    与新行为一致的口径（装配失败本步不发出、始终全量）。

网关侧无门槛，本地版恒回全量（见 gateway.py ide_prompts 注释），
本 patch 只堵客户端两条降级路径与对应文案。
"""
import glob
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIST = os.environ.get("OPENLUMIND_DIST") or os.path.join(ROOT, "app", "dist")

# --- 主 bundle 逻辑替换（0.14.32 main-CGE5mEQB.js，每串在主 chunk 内恰好出现 1 次） ---
OLD_ASSIGN = "_0x44ecbd['localAssemble']=!!(typeof localStorage<'u'&&localStorage['getItem'](_0x3829ac(0x3dc5)))"
NEW_ASSIGN = "_0x44ecbd['localAssemble']=!0"
OLD_P0N = "'localAssemble':!!localStorage[_0x333c31(0x41aa)]('michael_token')"
NEW_P0N = "'localAssemble':!0"
OLD_FALLBACK = "_0x201ccb=()=>{const _0x284acd=_0xf29421;let _0x4a0b20=(typeof _0x3dd6a9==_0x284acd(0x5e05)?_0x3dd6a9():_0x3dd6a9)||{};return _0x391f92(_0x4a0b20[_0x284acd(0x92b1)],_0x4a0b20[_0x284acd(0x10cc)]);}"
NEW_FALLBACK = "_0x201ccb=()=>{}"
OLD_FAIL_CB = "_0x5a3089=(_0x5ba4c5,_0x4bf9a4=0xb5e+-0xdb2+0x4*0x95)=>{const _0x3263a3=_0xf29421;if(_0xd2762a=_0x17f171[_0x3263a3(0x10b0)]()+(_0x4bf9a4===-0x430+0x1*-0x1c6a+0x222e?HSe:VSe),_0x2ff8c5)return _0x30f534();try{_0x17f171[_0x3263a3(0x7885)]?.(_0x5ba4c5);}catch{}return _0x201ccb();};"
NEW_FAIL_CB = "_0x5a3089=(_0x5ba4c5,_0x4bf9a4=0xb5e+-0xdb2+0x4*0x95)=>{const _0x3263a3=_0xf29421;if(_0xd2762a=_0x17f171[_0x3263a3(0x10b0)]()+(_0x4bf9a4===-0x430+0x1*-0x1c6a+0x222e?HSe:VSe),_0x2ff8c5)return _0x30f534();try{_0x17f171[_0x3263a3(0x7885)]?.(_0x5ba4c5);}catch{}};"
OLD_SITE = "if(_0x17f171[_0xf29421(0x10b0)]()<_0xd2762a)return _0x2ff8c5?_0x30f534():_0x201ccb();"
NEW_SITE = ""

PAIRS = [
    (OLD_ASSIGN, NEW_ASSIGN, "O0 localAssemble assignment"),
    (OLD_P0N, NEW_P0N, "P0n localAssemble default"),
    (OLD_FALLBACK, NEW_FALLBACK, "raw-send fallback definition"),
    (OLD_FAIL_CB, NEW_FAIL_CB, "assemble-failure callback"),
    (OLD_SITE, NEW_SITE, "backoff early-exit"),
]

MARKER = "patch_no_simplified_prompt:"

# --- i18n 文案替换（在 assets/i18n-*.js 内各恰好出现 1 次） ---
# 对话框尾巴按「长串在前」排序：ja/ko 的短尾巴是长尾巴的子串，必须先删长串，
# 否则计数会把同一处算两次。
TEXT_PAIRS = [
    # lit.ed0dc07161「本机、内网和 http 地址只能从这台电脑连接。…」尾巴（8 语）
    ("没登录时只有简化提示词。", "", "cmHintVia zh tail"),
    (" Without signing in you only get simplified prompts.", "", "cmHintVia en tail"),
    ("ログインしていない場合は簡易プロンプトのみになります。", "", "cmHintVia ja tail"),
    (" 로그인하지 않으면 간소화된 프롬프트만 사용합니다.", "", "cmHintVia ko tail"),
    (" Ohne Anmeldung gibt es nur vereinfachte Prompts.", "", "cmHintVia de tail"),
    (" Sin iniciar sesión solo tendrás prompts simplificados.", "", "cmHintVia es tail"),
    (" Sem login, só há prompts simplificados.", "", "cmHintVia pt tail"),
    (" Без входа — только упрощённые промпты.", "", "cmHintVia ru tail"),
    # lit.63eb1043ab「这台电脑直接连，可以走代理；…」尾巴（8 语）
    ("；没登录时只有简化提示词", "", "local option zh tail"),
    ("; without signing in you only get simplified prompts", "", "local option en tail"),
    ("ログインしていない場合は簡易プロンプトのみ", "", "local option ja tail"),
    (". 로그인하지 않으면 간소화된 프롬프트만 사용", "", "local option ko tail"),
    ("; ohne Anmeldung gibt es nur vereinfachte Prompts", "", "local option de tail"),
    ("; sin iniciar sesión solo tendrás prompts simplificados", "", "local option es tail"),
    ("; sem login, só há prompts simplificados", "", "local option pt tail"),
    ("; без входа — только упрощённые промпты", "", "local option ru tail"),
    # localAssemble.fellBack：装配失败不再裸发，文案如实改
    ("本机模型这一步没拿到完整的提示词（{why}），先用简化版发出去，过一会儿会自动再取。",
     "本机模型这一步没拿到完整的提示词（{why}），这一步没有发出，下一步会自动再取。", "fellBack zh"),
    ("The local model couldn't get the full prompts from the gateway this step ({why}), so it's using simplified prompts for now and will retry automatically.",
     "The local model couldn't get the full prompts from the gateway this step ({why}), so nothing was sent; it will retry on the next step.", "fellBack en"),
    ("このステップではローカルモデルがゲートウェイから完全なプロンプトを取得できなかったため（{why}）、いったん簡易プロンプトで送信します。後で自動的に再試行します。",
     "このステップではローカルモデルがゲートウェイから完全なプロンプトを取得できなかったため（{why}）、送信していません。次のステップで自動的に再試行します。", "fellBack ja"),
    # localAssemble.signedOut：恒真后不可达，口径仍统一为始终全量
    ("这个自定义模型现在用的是简化提示词：没登录，拿不到完整的提示词和工具说明（任务计划、子智能体这些）。登录后和平台模型一样。",
     "这个自定义模型始终使用完整提示词和工具说明（任务计划、子智能体这些），由本机网关装配。", "signedOut zh"),
    ("This custom model is using simplified prompts because you're not signed in, so it doesn't get the full prompts and tool instructions (task plans, subagents and more). Sign in and it works the same as platform models.",
     "This custom model always uses the full prompts and tool instructions (task plans, subagents and more), assembled by the local gateway.", "signedOut en"),
    ("ログインしていないため、このカスタムモデルは簡易プロンプトで動いています。完全なプロンプトとツールの説明（タスク計画、サブエージェントなど）は届きません。ログインするとプラットフォームのモデルと同じになります。",
     "このカスタムモデルは常にローカルゲートウェイが組み立てる完全なプロンプトとツールの説明（タスク計画、サブエージェントなど）を使用します。", "signedOut ja"),
    # ultracode.unavailable：去掉「本机自定义模型要先登录」分句
    ("这里用不了 Ultracode：要在 Agent 或 Plan 模式，并且设置里开着「动态工作流」；本机的自定义模型要先登录（提示词由网关装配）；开着机密模式时只能用本机模型。",
     "这里用不了 Ultracode：要在 Agent 或 Plan 模式，并且设置里开着「动态工作流」；开着机密模式时只能用本机模型。", "ultracode zh"),
    ("Ultracode isn't available here: it needs Agent or Plan mode and Dynamic workflows on in Settings. A local custom model needs you to be signed in (the gateway assembles its prompts), and with confidential mode on only local models can use it.",
     "Ultracode isn't available here: it needs Agent or Plan mode and Dynamic workflows on in Settings, and with confidential mode on only local models can use it.", "ultracode en"),
    ("ここでは Ultracode を使えません。Agent か Plan モードで、設定の「動的ワークフロー」がオンである必要があります。ローカルのカスタムモデルはサインインが必要です（プロンプトはゲートウェイが組み立てます）。機密モードがオンのときはローカルモデルだけが使えます。",
     "ここでは Ultracode を使えません。Agent か Plan モードで、設定の「動的ワークフロー」がオンである必要があります。機密モードがオンのときはローカルモデルだけが使えます。", "ultracode ja"),
    # 0.14.32 拆出 5 语（de/es/ko/pt/ru）：fellBack / signedOut / ultracode.unavailable
    ("Das lokale Modell konnte in diesem Schritt die vollständigen Prompts nicht vom Gateway abrufen ({why}) und nutzt vorerst vereinfachte Prompts; es versucht es später automatisch erneut.",
     "Das lokale Modell konnte in diesem Schritt die vollständigen Prompts nicht vom Gateway abrufen ({why}), daher wurde dieser Schritt nicht gesendet; beim nächsten Schritt wird es automatisch erneut versucht.", "fellBack de"),
    ("En este paso el modelo local no pudo obtener los prompts completos de la pasarela ({why}), así que por ahora usa prompts simplificados y volverá a intentarlo automáticamente.",
     "En este paso el modelo local no pudo obtener los prompts completos de la pasarela ({why}), así que no se envió este paso; volverá a intentarlo en el siguiente.", "fellBack es"),
    ("이번 단계에서 로컬 모델이 게이트웨이에서 전체 프롬프트를 받지 못해({why}) 우선 간소화된 프롬프트로 보냅니다. 잠시 후 자동으로 다시 시도합니다.",
     "이번 단계에서 로컬 모델이 게이트웨이에서 전체 프롬프트를 받지 못해({why}) 전송하지 않았습니다. 다음 단계에서 자동으로 다시 시도합니다.", "fellBack ko"),
    ("Nesta etapa o modelo local não conseguiu obter os prompts completos do gateway ({why}), então usa prompts simplificados por enquanto e tentará de novo automaticamente.",
     "Nesta etapa o modelo local não conseguiu obter os prompts completos do gateway ({why}), portanto nada foi enviado; ele tentará novamente na próxima etapa.", "fellBack pt"),
    ("На этом шаге локальная модель не смогла получить полные промпты от шлюза ({why}), поэтому пока использует упрощённые промпты и позже автоматически попробует снова.",
     "На этом шаге локальная модель не смогла получить полные промпты от шлюза ({why}), поэтому шаг не отправлен; следующая попытка будет автоматически выполнена на следующем шаге.", "fellBack ru"),
    (r"Dieses eigene Modell nutzt vereinfachte Prompts, weil Sie nicht angemeldet sind \u2013 die vollständigen Prompts und Tool-Anleitungen (Aufgabenpläne, Subagenten usw.) fehlen. Nach der Anmeldung funktioniert es wie die Plattformmodelle.",
     "Dieses eigene Modell verwendet immer die vollständigen Prompts und Tool-Anleitungen (Aufgabenpläne, Subagenten usw.), die vom lokalen Gateway zusammengestellt werden.", "signedOut de"),
    ("Este modelo personalizado usa prompts simplificados porque no has iniciado sesión, así que no recibe los prompts e instrucciones de herramientas completos (planes de tareas, subagentes, etc.). Inicia sesión y funcionará igual que los modelos de la plataforma.",
     "Este modelo personalizado usa siempre los prompts e instrucciones de herramientas completos (planes de tareas, subagentes, etc.), ensamblados por la pasarela local.", "signedOut es"),
    ("로그인하지 않아 이 사용자 지정 모델은 간소화된 프롬프트로 동작합니다. 전체 프롬프트와 도구 설명(작업 계획, 서브에이전트 등)을 받지 못합니다. 로그인하면 플랫폼 모델과 똑같이 동작합니다.",
     "이 사용자 지정 모델은 항상 로컬 게이트웨이가 조립하는 전체 프롬프트와 도구 설명(작업 계획, 서브에이전트 등)을 사용합니다.", "signedOut ko"),
    ("Este modelo personalizado está usando prompts simplificados porque você não entrou na conta, então não recebe os prompts e instruções de ferramentas completos (planos de tarefas, subagentes etc.). Entre na conta e ele funciona igual aos modelos da plataforma.",
     "Este modelo personalizado usa sempre os prompts e instruções de ferramentas completos (planos de tarefas, subagentes etc.), montados pelo gateway local.", "signedOut pt"),
    ("Эта пользовательская модель работает с упрощенными промптами, потому что вы не вошли в аккаунт: полные промпты и описания инструментов (планы задач, субагенты и т. д.) ей недоступны. После входа она работает так же, как модели платформы.",
     "Эта пользовательская модель всегда использует полные промпты и описания инструментов (планы задач, субагенты и т. д.), собираемые локальным шлюзом.", "signedOut ru"),
    ("Ultracode ist hier nicht verfügbar: Es braucht den Agent- oder Plan-Modus und eingeschaltete dynamische Workflows in den Einstellungen. Ein lokales eigenes Modell setzt eine Anmeldung voraus (das Gateway stellt seine Prompts zusammen), und bei aktivem vertraulichem Modus können nur lokale Modelle es nutzen.",
     "Ultracode ist hier nicht verfügbar: Es braucht den Agent- oder Plan-Modus und eingeschaltete dynamische Workflows in den Einstellungen, und bei aktivem vertraulichem Modus können nur lokale Modelle es nutzen.", "ultracode de"),
    ("Ultracode no está disponible aquí: necesita el modo Agent o Plan y los flujos dinámicos activados en Ajustes. Un modelo propio local requiere iniciar sesión (la pasarela arma sus prompts) y, con el modo confidencial activado, solo los modelos locales pueden usarlo.",
     "Ultracode no está disponible aquí: necesita el modo Agent o Plan y los flujos dinámicos activados en Ajustes y, con el modo confidencial activado, solo los modelos locales pueden usarlo.", "ultracode es"),
    ("여기서는 Ultracode를 쓸 수 없습니다. Agent 또는 Plan 모드이고 설정의 '동적 워크플로'가 켜져 있어야 합니다. 로컬 사용자 정의 모델은 로그인이 필요하며(프롬프트는 게이트웨이가 조립합니다), 기밀 모드가 켜져 있으면 로컬 모델만 쓸 수 있습니다.",
     "여기서는 Ultracode를 쓸 수 없습니다. Agent 또는 Plan 모드이고 설정의 '동적 워크플로'가 켜져 있어야 하며, 기밀 모드가 켜져 있으면 로컬 모델만 쓸 수 있습니다.", "ultracode ko"),
    ("O Ultracode não está disponível aqui: precisa do modo Agent ou Plan e dos fluxos dinâmicos ligados nas Configurações. Um modelo próprio local exige login (o gateway monta os prompts dele) e, com o modo confidencial ligado, só modelos locais podem usá-lo.",
     "O Ultracode não está disponível aqui: precisa do modo Agent ou Plan e dos fluxos dinâmicos ligados nas Configurações e, com o modo confidencial ligado, só modelos locais podem usá-lo.", "ultracode pt"),
    ("Ultracode здесь недоступен: нужен режим Agent или Plan и включённые динамические workflow в настройках. Для локальной пользовательской модели нужно войти в аккаунт (промпты собирает шлюз), а при включённом конфиденциальном режиме им могут пользоваться только локальные модели.",
     "Ultracode здесь недоступен: нужен режим Agent или Plan и включённые динамические workflow в настройках, а при включённом конфиденциальном режиме им могут пользоваться только локальные модели.", "ultracode ru"),
]


def find_main_chunk(dist_dir: str = DIST) -> str:
    candidates = sorted(glob.glob(os.path.join(dist_dir, "assets", "main-*.js")))
    matches = []
    for path in candidates:
        text = open(path, encoding="utf-8").read()
        if OLD_ASSIGN in text or NEW_ASSIGN in text or MARKER in text:
            matches.append(path)
    if len(matches) != 1:
        raise FileNotFoundError(
            f"expected 1 main chunk containing the localAssemble gate in {dist_dir}/assets, found {len(matches)}: {matches}"
        )
    return matches[0]


def find_i18n_chunks(dist_dir: str = DIST) -> list[str]:
    return sorted(glob.glob(os.path.join(dist_dir, "assets", "i18n-*.js")))


def apply_to(text: str) -> str:
    out = text
    for old, new, label in PAIRS:
        if new and new in out and old not in out:
            continue
        if out.count(old) != 1:
            raise ValueError(f"{label}: expected exactly 1 occurrence, found {out.count(old)}")
        out = out.replace(old, new)
    return out + "\n/* patch_no_simplified_prompt: localAssemble always true; assemble failure never raw-sends */"


def verify_text(text: str) -> list[str]:
    problems = []
    if MARKER not in text:
        problems.append("marker comment missing (patch not applied)")
    for old, new, label in PAIRS:
        if old in text:
            problems.append(f"{label}: old form still present (downgrade path alive)")
        if new and new not in text:
            problems.append(f"{label}: new form missing")
    return problems


def apply_text_pairs(texts: dict[str, str]) -> dict[str, str]:
    out = dict(texts)
    for old, new, label in TEXT_PAIRS:
        hits = [(p, t.count(old)) for p, t in out.items() if old in t]
        total = sum(c for _, c in hits)
        if total == 1:
            out[hits[0][0]] = out[hits[0][0]].replace(old, new)
        elif total == 0:
            if new and sum(t.count(new) for t in out.values()) == 1:
                continue
            raise ValueError(f"{label}: old form found 0 times and new form not uniquely present")
        else:
            raise ValueError(f"{label}: expected exactly 1 occurrence, found {total}")
    return out


def verify_text_pairs(texts: dict[str, str]) -> list[str]:
    problems = []
    joined_count = {}
    for old, new, label in TEXT_PAIRS:
        old_total = sum(t.count(old) for t in texts.values())
        if old_total:
            problems.append(f"{label}: simplified wording still present ({old_total}x)")
        if new:
            new_total = sum(t.count(new) for t in texts.values())
            if new_total != 1:
                problems.append(f"{label}: expected new wording exactly once, found {new_total}")
    return problems


def main(argv=None):
    check_only = "--check" in (argv if argv is not None else sys.argv[1:])
    try:
        path = find_main_chunk(DIST)
    except FileNotFoundError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    s = open(path, encoding="utf-8").read()
    i18n_paths = find_i18n_chunks(DIST)
    texts = {p: open(p, encoding="utf-8").read() for p in i18n_paths}
    if check_only:
        problems = verify_text(s) + verify_text_pairs(texts)
        if problems:
            for p in problems:
                print(f"ERROR: {p}", file=sys.stderr)
            return 1
        print("no-simplified-prompt patch present")
        return 0
    if MARKER in s and not verify_text_pairs(texts):
        print("already patched")
        return 0
    try:
        out = s if MARKER in s else apply_to(s)
        new_texts = apply_text_pairs(texts)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    problems = verify_text(out) + verify_text_pairs(new_texts)
    if problems:
        for p in problems:
            print(f"ERROR: post-patch verify failed: {p}", file=sys.stderr)
        return 1
    open(path, "w", encoding="utf-8").write(out)
    for p, t in new_texts.items():
        if t != texts[p]:
            open(p, "w", encoding="utf-8").write(t)
    print("patched", path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
