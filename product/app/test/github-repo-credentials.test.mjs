// GitHub 读取的凭据与止损守卫。
//
// 事故长什么样（2026-12-02 实测）：用户在同一轮里问 openlumind 分析一个公开仓库，
// github_repo 连着 overview/readme 两次 403 `API rate limit exceeded for <出口 IP>`，
// 报错是一整坨原始 JSON；模型据此判定"访问问题、换路子读不到更多"，转 deepwiki、
// 转 git clone、派了 2 个后台任务，输入 token 堆到 26M，耗时 6m55s。
// 同一时刻用 IDE 自带的 repo 工具读同一个仓库成功——工具实现同源，差别在凭据：
// 本机用 gh auth 登录，token 在 gh 的凭据库里，不在进程环境也不在 shell export；
// github_token() 原来只认那两处，于是发出匿名请求撞匿名配额。
//
// 这个文件守三件机制，每件都要能被反向破坏逮住：
//   ① github_token() 有 gh auth token 这条回退（且用 resolve_system_command 找 gh）；
//   ② github_get_json 的错误过 github_error_text，不再把原始 JSON 吐给模型；
//   ③ 403/429 的错误文本带"停止换路子 / 不要派后台任务"的止损指令。
// 正向断言跑在剥掉注释的源码上——注释里逐字引用旧写法是本项目既有风格，
// 不剥的话断言会匹配到说明文字，把已经删掉的契约误判成还在。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const RS = readFileSync(join(HERE, "../src-tauri/src/knowledge.rs"), "utf8");
const RS_CODE = RS.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");

const fn = (name, text = RS_CODE) => {
  const at = text.indexOf(`fn ${name}(`);
  assert.ok(at >= 0, `找不到函数 ${name}`);
  return text.slice(at, text.indexOf("\n}\n", at) + 3);
};

test("github_token 认 gh 的登录态，且用系统命令解析而非裸调", () => {
  const token = fn("github_token");
  assert.match(token, /gh_auth_token\(\)/,
    "gh auth token 回退没了 —— 只用 env + login_shell 时，gh 登录的用户永远是匿名请求");
  // 顺序也不能反：gh 是最后一级兜底，不能在 shell 探测之前就起子进程。
  assert.ok(token.indexOf("login_shell_env") < token.indexOf("gh_auth_token"),
    "gh 回退跑到了登录 shell 探测前面 —— 每次都要起子进程，白付 4 秒预算");
  const gh = fn("gh_auth_token");
  assert.match(gh, /resolve_system_command\("gh"\)/,
    "裸调 gh 会被 GUI 启动的精简 PATH 卡住，也可能被仓库里的同名可执行文件劫持");
  assert.match(gh, /recv_timeout/,
    "gh 探测没有超时预算 —— keychain 首次授权卡住会把工具调用永久挂起");
});

test("github_get_json 的错误过 github_error_text，不再吐原始 JSON", () => {
  const get = fn("github_get_json");
  assert.match(get, /github_error_text\(code, &body, authed\)/,
    "错误又走回原始响应体拼接 —— 模型收到一坨 403 JSON 就会换路子、派后台任务");
  assert.doesNotMatch(get, /format!\("GitHub returned/,
    "原始 JSON 拼串还在 github_get_json 里");
  // 共用函数保持原样：改它会影响 GitLab/Gitee/Codeberg，那些人的错误文本不是这次的问题。
  assert.match(fn("api_get_json"), /return Err\(format!\("\{label\} returned \{status\}/,
    "api_get_json 的错误形状变了 —— 它对其他 provider 仍应是原行为");
});

test("403/429 的错误文本带停止换路子的止损指令", () => {
  const text = fn("github_error_text");
  assert.match(text, /停止换路子/,
    "错误文本没叫停换路 —— 模型会继续试 deepwiki / 网页 / clone，token 再次爆掉");
  assert.match(text, /不要派后台任务/,
    "错误文本没禁止后台任务 —— 26M token 那条链子会重演");
  assert.match(text, /gh auth login|GITHUB_TOKEN/,
    "错误文本没告诉用户怎么配凭据 —— 只说'配额用尽'等于没给出口");
  // 两种分支都要带：带 token 仍限流时也不能换路，否则认证用户可以无限重试。
  const authed = text.match(/403 \| 429 if authed =>[^,]+,/);
  const anon = text.match(/403 \| 429 =>[^,]+,/);
  assert.ok(authed && anon, "403/429 的 authed / 匿名两条分支缺一条");
  assert.match(authed[0], /停止换路子/, "已带 token 的限流分支没叫停换路");
  assert.match(anon[0], /停止换路子/, "匿名限流分支没叫停换路");
});
