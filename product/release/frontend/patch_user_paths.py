#!/usr/bin/env python3
"""Wire the pinned 0.14.32 frontend into the OpenLumind user directory without relocating projects."""
import argparse
import os
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import patch_brand_table as pbt  # noqa: E402

IMPORT = (
    "import { userStateDir as __olUserStateDir, settingsRelativePath as __olSettingsPath"
    ", npmInstallPrefix as __olNpmPrefix, invalidatePluginUserConfigCache as __olInvalidateUserConfig"
    ", readUserSettingsForPlugin as __olReadUserSettingsForPlugin"
    ", readUserSettingsEntry as __olReadUserSettingsEntry"
    ", createUserScopedFileReader as __olCreateUserScopedFileReader"
    ", createUserAgentsIo as __olCreateUserAgentsIo"
    ", readCcPluginsList as __olReadCcPluginsList"
    ", readCcPluginFile as __olReadCcPluginFile"
    ", readPluginHookFile as __olReadPluginHookFile"
    " } from './ol_user_paths.js';\n"
)
REPLACEMENTS = (
    ("[_0x2efa1a,'user_settings',_0x4e6f10(0x6e65)]",
     "[_0x2efa1a,'user_settings',__olSettingsPath('user_settings')]"),
    ("var o1=_0x19bce0(0x1aa9),T1n=", "var o1=__olUserStateDir,T1n="),
    # c1 is also used by the project settings editor; preserve its two lookup paths.
    ("c1=_0x341dae=>[o1+'/'+_0x341dae,T1n+'/'+_0x341dae]",
     "c1=_0x341dae=>['.mrdayone/'+_0x341dae,T1n+'/'+_0x341dae]"),
    *((f"l1({home},c1({decoder}(0x6d62)))", f"l1({home},[__olSettingsPath('user_settings')])")
      for home, decoder in (("_0x45890c", "_0x5a1596"), ("_0x4ac416", "_0x14f629"),
                            ("_0x5cecb1", "_0x5e2ade"), ("_0x8ceafc", "_0x481ff7"))),
    # Route l1 user-settings lookups (and patch_context_wave3 refreshSettings) through plugin_user_config_read
    (r"async function l1(_0x222be0,_0x3a5ac0){const _0x4a9776=_0x19bce0;for(let _0x44abc6 of _0x3a5ac0)try{let _0x3b4d09=await J['readTextFile'](String(_0x222be0)[_0x4a9776(0x35db)](/\/+$/,'')+'/'+_0x44abc6);if(_0x3b4d09)return{'text':_0x3b4d09,'rel':_0x44abc6};}catch{}return{'text':'','rel':_0x3a5ac0[-0x2*0xf33+0x1*-0x1e6d+0x3cd3]};}",
     r"async function l1(_0x222be0,_0x3a5ac0){const _0x4a9776=_0x19bce0;let _0x5f9d01=async(_0x1c7a,_0x2b8e)=>{for(let _0x44abc6 of _0x2b8e)try{let _0x3b4d09=await J['readTextFile'](String(_0x1c7a)[_0x4a9776(0x35db)](/\/+$/,'')+'/'+_0x44abc6);if(_0x3b4d09)return{'text':_0x3b4d09,'rel':_0x44abc6};}catch{}return{'text':'','rel':_0x2b8e[-0x2*0xf33+0x1*-0x1e6d+0x3cd3]};};if(Array['isArray'](_0x3a5ac0)&&_0x3a5ac0['length']===1&&_0x3a5ac0[0]===__olSettingsPath('user_settings'))return __olReadUserSettingsEntry(J?.['invoke'],_0x5f9d01,_0x222be0,_0x3a5ac0);return _0x5f9d01(_0x222be0,_0x3a5ac0);}"),
    ("_0x3273dc+'/.mrdayone/settings.json'", "_0x3273dc+'/'+__olSettingsPath('user_settings')"),
    ("'readText':_0x279997=>J[_0x19bce0(0x7bb1)](_0x279997)",
     "'readText':_0x279997=>__olReadUserSettingsForPlugin(J?.['invoke'],_0x279998=>J[_0x19bce0(0x7bb1)](_0x279998),_0x279997,{'force':!0})"),
    ("'refresh':async()=>{p1={'root':null,'ts':0x0},",
     "'refresh':async()=>{__olInvalidateUserConfig(),p1={'root':null,'ts':0x0},"),
    ("d2='',p1={'root':null,'ts':0x0},await b2(),v2(),_0x5ab75a;",
     "__olInvalidateUserConfig(),d2='',p1={'root':null,'ts':0x0},await b2(),v2(),_0x5ab75a;"),
    ("{'readDir':J[_0x14f629(0x686d)],'readTextFile':J['readTextFile'],'home':_0x4ac416,",
     "{...__olCreateUserAgentsIo(J?.['invoke'],_0xd=>J[_0x14f629(0x686d)](_0xd),_0xf=>J['readTextFile'](_0xf),_0x4ac416),'home':_0x4ac416,"),
    ("P3=dWe({'readText':_0x23c8c9=>J[_0x19bce0(0x7bb1)](_0x23c8c9),",
     "P3=dWe({'readText':__olCreateUserScopedFileReader(J?.['invoke'],_0x23c8c9=>J[_0x19bce0(0x7bb1)](_0x23c8c9)),"),
    ("'pluginHooks':async()=>RGe(YGe(await G6(),f1[_0x19bce0(0x6d2b)]),_0x4c3455=>J[_0x19bce0(0x7bb1)](_0x4c3455))",
     "'pluginHooks':async()=>RGe(YGe(await G6(),f1[_0x19bce0(0x6d2b)]),_0x4c3455=>__olReadPluginHookFile(J?.['invoke'],_0x4c3456=>J[_0x19bce0(0x7bb1)](_0x4c3456),_0x4c3455))"),
    ("async function G6(){return LGe({'skillsRoot':q?await _2():'','readDir':J['readDir'],'readTextFile':J['readTextFile']});}",
     "async function G6(){return __olReadCcPluginsList(J?.['invoke'],async()=>LGe({'skillsRoot':q?await _2():'','readDir':J['readDir'],'readTextFile':J['readTextFile']}));}"),
    ("'readCc':(_0x18c123,_0x1769a0)=>J['readTextFile'](_0x18c123[_0x56f8a9(0x74c1)]+'/'+_0x1769a0)",
     "'readCc':(_0x18c123,_0x1769a0)=>__olReadCcPluginFile(J?.['invoke'],_0x18c124=>J['readTextFile'](_0x18c124),_0x18c123,_0x1769a0)"),
    # 空态只由"插件/扩展/组装/读取错误"决定，不能再把 ownConfig.items 算进去：
    # 用户只在自己 settings 里声明了工具、没装任何插件时，页面原来一声不吭；
    # 去掉这一项后才会显示诚实的"还没有插件。"，而不是把空列表伪装成有内容。
    ("_0x1ead55=!_0x491cc6['length']&&!_0x547e92&&!_0x45cc1a[_0x13584b(0x1387)]&&!_0x1acf31[_0x13584b(0x1387)]&&!_0x2dc966?.[_0x13584b(0x1cdd)]&&!_0x3ca15c[_0x13584b(0x1387)]",
     "_0x1ead55=!_0x491cc6['length']&&!_0x547e92&&!_0x45cc1a[_0x13584b(0x1387)]&&!_0x2dc966?.[_0x13584b(0x1cdd)]&&!_0x3ca15c[_0x13584b(0x1387)]"),
    ("z9+'/.mrdayone/settings.json'", "z9+'/'+__olSettingsPath('user_settings')"),
    ("stateDirs:_0x1f4a66=[_0x19bce0(0x1aa9)]", "stateDirs:_0x1f4a66=[__olUserStateDir]"),
    ("'stateDirs':[o1,T1n]", "'stateDirs':[o1]"),
    (r"/[\\/]\.(?:mrdayone|claude)[\\/]settings\.json$/", r"/[\\/]\.(?:openlumind|mrdayone|claude)[\\/]settings\.json$/"),
    ("settingsLabel:_0x382b7f=_0x19bce0(0x4b70)", "settingsLabel:_0x382b7f='~/'+__olSettingsPath('user_settings')"),
    ("let _0x29a5f9='~/.mrdayone/settings.json'", "let _0x29a5f9='~/'+__olSettingsPath('user_settings')"),
    *((f"'{pbt.encode(old)}'", f"'{pbt.encode(new)}'") for old, new in (
        ("（~/.mrdayone/settings.json 读不出来：", "（~/.openlumind/settings.json 读不出来："),
        ("来自 ~/.mrdayone/settings.json 与 ~/.mrdayone/agents/。禁用只是暂不加载，不会修改文件。",
         "来自 ~/.openlumind/settings.json 与 ~/.openlumind/agents/。禁用只是暂不加载，不会修改文件。"),
        ("你在 ~/.mrdayone 里写的员工、钩子、命令和工具。",
         "你在 ~/.openlumind 里写的员工、钩子、命令和工具。"),
        ("用户自己写的（~/.mrdayone/settings.json、~/.mrdayone/agents/）：",
         "用户自己写的（~/.openlumind/settings.json、~/.openlumind/agents/）："),
        ("找不到 IDE 家目录（~/.mrdayone）。",
         "找不到 IDE 家目录（~/.openlumind）。"),
        (" 开头没有 --- 包起来的说明（name、description 等），照 ~/.mrdayone/agents 里的例子写",
         " 开头没有 --- 包起来的说明（name、description 等），照 ~/.openlumind/agents 里的例子写"),
        ("[不可用] agent_config 只在桌面版里能用：员工、钩子、命令都落在这台电脑的 ~/.mrdayone 里。",
         "[不可用] agent_config 只在桌面版里能用：员工、钩子、命令都落在这台电脑的 ~/.openlumind 里。"),
        (" 项能力（工具/知识库/角色/命令/项目栈覆盖/官方文档域名）**没有启用**——跟着 git clone 下来的文件不能给自己加能力，否则打开一个别人的仓库就等于让它往外发数据。确实要用的话，把那几段抄进你自己的 ~/.mrdayone/settings.json。（这里的 disabled 照常生效，关能力任何来源都允许。）",
         " 项能力（工具/知识库/角色/命令/项目栈覆盖/官方文档域名）**没有启用**——跟着 git clone 下来的文件不能给自己加能力，否则打开一个别人的仓库就等于让它往外发数据。确实要用的话，把那几段抄进你自己的 ~/.openlumind/settings.json。（这里的 disabled 照常生效，关能力任何来源都允许。）"),
        ("）**没有启用**——跟着 git clone 下来的说明不能直接进你的智能体。确实要用，把它们拷进你自己的 ~/.mrdayone/",
         "）**没有启用**——跟着 git clone 下来的说明不能直接进你的智能体。确实要用，把它们拷进你自己的 ~/.openlumind/"),
        # 注意：迁移备份仍留在旧目录 ~/.mrdayone/assemblies/.backup（那正是"旧版存储"），
        # 这条文案不改，否则等于告诉用户去新目录找一个从来不存在备份。
        ("这边没有用户规则（~/.mrdayone/rules.md 是空的）",
         "这边没有用户规则（~/.openlumind/rules.md 是空的）"),
        ("没配推到手机的渠道（用户在 ~/.mrdayone/settings.json 写一段 \"push\" 之后才会推到手机）",
         "没配推到手机的渠道（用户在 ~/.openlumind/settings.json 写一段 \"push\" 之后才会推到手机）"),
        ("~/.mrdayone/settings.json",
         "~/.openlumind/settings.json"),
    )),
    ("_0x576b73+'/.mrdayone/skill-runtime'", "_0x576b73+'/'+__olUserStateDir+'/skill-runtime'"),
    ("+_0x2c4329+_0x537517(0x1aa9)+_0x2c4329+_0x537517(0x4847)",
     "+_0x2c4329+__olUserStateDir+_0x2c4329+_0x537517(0x4847)"),
    (r"/\/\.mrdayone\/skill-runtime$/", r"/\/\.openlumind\/skill-runtime$/"),
    ("lsr=b8?'%USERPROFILE%\\x5c.mrdayone\\x5cnpm-global':'$HOME/.mrdayone/npm-global'", "lsr=__olNpmPrefix(b8)"),
)

# 这些路径在 bundle 里出现多次（发给模型的插件/技能说明、以及用户能看到的
# "命令来自插件目录"确认框），每一处都指用户目录，所以全部搬走。
# 项目级 `.mrdayone/` 与旧版迁移备份 `~/.mrdayone/assemblies/.backup` 不在其中：
# 前者是跟仓库走的项目状态，后者本来就在旧目录里，改了就变成指错地方。
BULK_REPLACEMENTS = (
    ("~/.mrdayone/assemblies", "~/.openlumind/assemblies"),
    ("~/.mrdayone/skills/", "~/.openlumind/skills/"),
    ("~/.mrdayone/mcp.json", "~/.openlumind/mcp.json"),
)


def _already_applied(source: str, old: str, new: str) -> bool:
    # 有的新锚点把旧锚点整个包在里面（比如 refresh 前面加 invalidate），
    # 所以判断"旧锚点没了"必须先把新锚点抠掉，不能直接 `old in source`。
    return source.count(new) == 1 and old not in source.replace(new, '', 1)


def patch(source: str) -> str:
    """Check every user-side attachment; reject a partly applied or changed bundle."""
    if source.count(IMPORT) == 1:
        if any(not _already_applied(source, old, new) for old, new in REPLACEMENTS):
            raise ValueError('OpenLumind user path patch is incomplete')
    elif IMPORT in source:
        raise ValueError('duplicate OpenLumind user path import')
    else:
        for old, new in REPLACEMENTS:
            if source.count(old) != 1 or new in source:
                raise ValueError(f'user path anchor changed: {old}')
            source = source.replace(old, new, 1)
        source = IMPORT + source
    # 迁移备份本来就留在旧目录；如果哪天 bundle 里把它当普通用户路径露出来，
    # 说明锚点/文案结构变了，先停下人工确认，别让惰性整批替换把它一起搬走。
    if '~/.mrdayone/assemblies/.backup' in source:
        raise ValueError('legacy migration backup path is no longer allowed in the bulk rewrite')
    for old, new in BULK_REPLACEMENTS:
        if old in source:
            source = source.replace(old, new)
    return source


def patch_i18n_literals(source: str) -> str:
    """Move user-wide paths in the per-locale literal table; keep legacy/project paths.

    The plugin page's human copy comes from this table's `zh-CN` value and the
    current locale's entry. Changing only the main bundle leaves every other
    language showing the old `~/.mrdayone` path (and breaks the literal lookup
    for zh-CN, because the table is indexed by the visible source text).
    """
    parts = re.split(r'(?="lit\.[0-9a-f]+":\{)', source)
    for index, part in enumerate(parts):
        if '~/.mrdayone' not in part:
            continue
        chinese = re.search(r'"zh-CN":`([^`]*)`', part)
        # "备份" entries deliberately name the old storage the data was copied from.
        if chinese and '备份' in chinese.group(1):
            continue
        parts[index] = part.replace('~/.mrdayone', '~/.openlumind')
    return ''.join(parts)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    dist = Path(os.environ.get('OPENLUMIND_DIST', root / 'app/dist'))
    candidates = [p for p in (dist / 'assets').glob('main-*.js') if 'function dWe(' in p.read_text()]
    if len(candidates) != 1:
        parser.error('expected one release bundle with a user settings loader')
    path = candidates[0]
    source = path.read_text()
    result = patch(source)
    if args.check and result != source:
        parser.error('OpenLumind user path wiring is missing')
    if not args.check and result != source:
        path.write_text(result)

    literals = sorted((dist / 'assets').glob('i18n-literals-*.js'))
    literals = [item for item in literals if "Object.freeze(" in item.read_text(encoding='utf-8')]
    if len(literals) != 1:
        parser.error('expected one release i18n literal table')
    literal_source = literals[0].read_text(encoding='utf-8')
    literal_result = patch_i18n_literals(literal_source)
    if args.check and literal_result != literal_source:
        parser.error('OpenLumind user path copy is missing from the i18n literal table')
    if not args.check and literal_result != literal_source:
        literals[0].write_text(literal_result, encoding='utf-8')
    print('OpenLumind user paths OK:', path.name, '/', literals[0].name)


if __name__ == '__main__':
    main()
