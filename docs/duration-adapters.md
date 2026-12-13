# 让其他云游戏也能读免费时长

启动器读时长的原理：把客户端已登录的浏览器配置**复制一份到临时目录**，用副本开一个**隐藏窗口**
打开官网，记录页面自己发出的 JSON 响应，再从里面解析「免费时长 / 付费时长 / 畅玩卡」。

> 副本只用于读取，读完就删；**不会改动客户端自己的登录状态**。
> 如果客户端正在运行，会跳过读取并提示「先关掉再刷新」，避免两边同时登录互相影响。

解析顺序（前面的优先）：

1. **`duration-adapters.json` 里针对该域名的配置**（最准，新站点推荐）
2. **内置适配器**：鹰角系（`wallet_info`）、manjuu 系（`userAssetDetail`）
3. **通用推断**：同一层对象里同时出现「免费时间字段」和「付费时间字段」就认；
   字段名里有 `minute` / `second` / `ms` 会按对应单位换算，没有单位按秒算

> 通用推断只是兜底，单位不确定时数值可能偏大/偏小；要准确就给该站点写一条配置。

## 配置方法

在下面任意一个位置新建/编辑 `duration-adapters.json`：

- `%APPDATA%\CloudClientForge\duration-adapters.json`
- 或者 CloudClientForge 程序目录（和 `CloudClientForge.exe` 同级）

```json
[
  {
    "host": "example\\.com$",
    "free": "data.freeTime",
    "paid": "data.payTime",
    "unit": "seconds",
    "cardActive": "data.vipCardActive",
    "cardExpire": "data.vipCardExpireTime"
  }
]
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `host` | 是 | 正则，匹配客户端域名（不区分大小写） |
| `free` | 二选一 | 免费时长的 JSON 路径，从响应根开始，用 `.` 分隔 |
| `paid` | 二选一 | 付费时长的 JSON 路径 |
| `total` | 二选一 | 只有「剩余总时长」、没有分免费/付费时用这个（和 `free` + `paid` 二选一） |
| `unit` | 否 | `seconds` / `minutes` / `milliseconds`，默认 `minutes` |
| `url` | 否 | 改成打开哪个页面（例如时长只在「用户中心」页才请求时填那个地址） |
| `cardActive` | 否 | 畅玩卡是否有效的字段路径（布尔值） |
| `cardExpire` | 否 | 畅玩卡过期时间戳（秒或毫秒都可以） |

只有总时长的站点示例：

```json
[
  {
    "host": "yh\\.wanmei\\.com$",
    "total": "data.remainedDuration",
    "unit": "minutes",
    "cardActive": "data.remainedVipDuration"
  }
]
```

界面会显示成「剩余 10 小时」。内置适配器已经覆盖：鹰角系、manjuu 系、完美/异环（`remainedFreeDuration` / `remainedRechargeDuration` / `remainedVipDuration`）。

改完回到启动器点 **「刷新」** 即可，不用重启。

## 不知道字段叫什么？

如果启动器读取超时，会把该站点接口的**字段结构**写到：

```
%APPDATA%\CloudClientForge\duration-shapes\<域名>.json
```

里面只有字段路径和类型，没有具体数值/账号信息。把这个文件发出来，就能照着它写一条配置。
