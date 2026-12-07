# Imemory(原始碼快照)

[English](README.md)

Imemory 是建立在 [Nostr](https://github.com/nostr-protocol/nips) 上、以圖片為主的社群 App。
使用者用自己的 Nostr 簽署器登入,每一則貼文、留言、按讚與追蹤都是使用者自己簽署的事件。
App 不保管任何私鑰。

這個儲存庫是**供閱讀的快照**:平台的 relay 與部分網頁介面。它不是完整的應用程式,也不以正式版本的方式維護。

## 內容

| 路徑 | 內容 |
|---|---|
| [`apps/relay`](apps/relay/README.md) | 平台 relay:Go、[khatru](https://pkg.go.dev/fiatjaf.com/nostr/khatru) 與 PostgreSQL。可以單獨建置與測試;資料表在 [schema.sql](apps/relay/schema.sql)。 |
| `src/app` | Next.js 頁面:動態、探索、主題標籤、搜尋、貼文與個人頁、通知、設定、登入與首次登入引導。 |
| `src/components` | 這些頁面使用的 React 元件(貼文、留言、發文框、提及與標記的人、靜音、封鎖、個人頁、設定)。 |
| `src/hooks`、`src/stores`、`src/types`、`src/i18n`、`src/styles` | 用戶端 hooks、Zustand store、共用型別、語系路由、樣式。 |
| `messages` | 英文與台灣繁體中文的介面文字。 |
| `test-vectors` | 標準事件 JSON 與提及的共用測試向量,TypeScript 與 Go 兩邊都使用。 |

## 不包含的部分

介面會從 `src/lib` 等處匯入伺服器程式、API 路由、資料庫結構與設定,這些不在快照裡,所以網頁 App
無法從這個儲存庫建置或執行。relay 可以,指令見它的 README。

## 技術

- 網頁:Next.js 16、React 19、TypeScript、Tailwind CSS 4、Zustand 5、TanStack Query 5、
  next-intl 4、nostr-tools 2。需要被搜尋引擎找到的頁面由伺服器渲染。
- Relay:Go、khatru、pgx、PostgreSQL 16。
- Nostr:NIP-01、05、07、09、11、18、21、22、25、36、44、46、51、62、68,圖片使用 Blossom。

## 參與

目前不接受 Pull Request。歡迎開 Issue:回報錯誤、提問與建議。

資安問題請依 [SECURITY.md](SECURITY.md) 私下回報,不要開公開的 Issue。

## 授權

[Apache License 2.0](LICENSE)。署名見 [NOTICE](NOTICE) 與
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
