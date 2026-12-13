# 办公模板库本地缓存（office-templates）

从知识库 `office-ppt` 域拉取的真模板文件，供本地 PPT 交付使用。**不进 git**（`.gitignore` 已忽略 `ppt/` 与 `_catalog/` 下的二进制，只保留本说明和 `index.json`）。

## 里面有什么

- `ppt/*.pptx` —— 真模板（36 个，约 580MB），覆盖年终总结、商务汇报、产品发布、党政党建、教育幼儿、医疗护理、竞聘述职、个人简历、公司简介等。
- `_catalog/fill.py` —— 官方套用工具（123KB）：`inventory` 看清模板每页文字框，`fill` 按计划选页、换字、删框。用法在文件头。
- `index.json` —— 每个模板的文件名、体积、sha256 前缀，以及收集时间。

## 怎么用

```bash
# 看清一个模板的结构
python3 _catalog/fill.py inventory ppt/034.pptx
```

## 为什么不是全量 6400 个

| 通道 | 结论 |
| :--- | :--- |
| 七牛 S3 桶 `mrdayone-ppt` | 私有桶。匿名 ListObjects 返回 `NotSupportAnonymous`，匿名 GET 返回 400，只有带 `X-Amz-Signature` 的链接能下。 |
| `https://code.mrday.one/api/knowledge/search` | 端点存在（GET 405、POST 可用），但需要 `Authorization: Bearer sk-michael-…`；本机密钥库里 10 个 key 全部 401。 |
| `knowledge_search` 工具（唯一可用通道） | 每次最多返回 12–20 条，**没有 offset / page 参数**，无法枚举全集。每次调用会返回 12 小时有效的签名链接。 |

所以本目录是「按主题检索能命中的那部分」，不是全库镜像。要继续扩充，用知识库检索按新主题拿链接再下（脚本模式见下）。

## 继续扩充的做法

1. 调 `knowledge_search`，`domain=office-ppt`，换主题词（如「房地产 建筑 制造 物流」「节日 年会 庆典」「项目提案 商业计划书」），`top_k=20`。
2. 从结果里取每条的「下载：」URL（12 小时内有效），按下面的模式下载：

```bash
B='https://mrdayone-ppt.s3.cn-east-1.qiniucs.com'
Q='?X-Amz-Algorithm=...&X-Amz-Signature=<每条不同>'
curl -sS -o "ppt/名字.pptx" "$B/<URL编码文件名>.pptx$Q"
```

3. 重跑 `index.json` 生成（见下），核对签名链接是否过期（过期返回 403/400）。

重新生成索引：

```bash
cd product/reference/office-templates && python3 - <<'PY'
import os,json,hashlib
rows=[]
for f in sorted(os.listdir('ppt')):
    if not f.endswith('.pptx'): continue
    p='ppt/'+f; st=os.stat(p)
    rows.append({'file':f,'bytes':st.st_size,'mb':round(st.st_size/1048576,1),'sha256':hashlib.sha256(open(p,'rb').read()).hexdigest()[:16]})
json.dump({'collected_at':'2026-12-12','count':len(rows),'total_mb':round(sum(r['bytes'] for r in rows)/1048576,1),'templates':rows},open('index.json','w'),ensure_ascii=False,indent=1)
print(len(rows))
PY
```

## 安全审查

- 下载内容逐个校验：`file` 确认是 `Microsoft PowerPoint 2007+` 真包，HTTP 200 且非空才改名落盘。
- 模板本身是数据文件，不含宏执行链；`fill.py` 是官方套用脚本，已随包，运行前按需审阅。
- 没有伪造、没有覆盖本地已有文件：下载器遇同名文件直接 `skip`。

## 全量同步工具（拿到 SecretKey 后用）

`product/tools/office_templates_sync.py` 是纯标准库写的七牛 S3 同步器（AWS SigV4 自签，无第三方依赖）：

- `ListObjectsV2` 按 `ContinuationToken` 全量翻页，能列出桶里每一个对象（含大小 / ETag）。
- `GetObject` 断点续传（`Range` + `.part`）、并发、按大小 + sha256 + ETag 去重，遇同名 `skip`。
- 按类目归到 `product/reference/office-templates/<类目>/`（`--flat` 平铺回 `ppt/`），可重建 `index.json`。
- 凭据只从本机密钥库（`Mr. Day One 密钥库` 的 `QINIU_AK` / `QINIU_SK`）或环境变量读，不进 argv、不打印。

```bash
# 1) 把 AK/SK 存进密钥库（值在终端输入，不进历史；或用 App 密钥库页面新增）
security add-generic-password -U -s "Mr. Day One 密钥库" -a QINIU_AK -w
security add-generic-password -U -s "Mr. Day One 密钥库" -a QINIU_SK -w
# 2) 自检 → 看规模 → 全量拉并重建索引
python3 product/tools/office_templates_sync.py --self-test
python3 product/tools/office_templates_sync.py --status
python3 product/tools/office_templates_sync.py --write-index
# 只重签 office-ppt.md 里那 24 个已知名字（list 权限受限、但 get 可用时）
python3 product/tools/office_templates_sync.py --keys-file /tmp/md24.txt
```
