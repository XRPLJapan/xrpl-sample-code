# Delegate（Permission Delegation）

XRPLで、あるアカウント（委任者）が別のアカウント（代理人）にトランザクションの送信権限を委任するスクリプト集です。
代理人は、委任者の秘密鍵を共有されることなく、委任された範囲のトランザクションを委任者の代わりに送信できます。

- **DelegateSet**: 代理人に権限を委任する（Permissionsを空にすると、委任をすべて取り消す）
- **委任されたトランザクション**: 代理人が `Delegate` フィールドを付けて、委任者の代わりに送信する

**注意:** 2026/12/09 現在、PermissionDelegationV1_1 AmendmentはMainnet / Testnet / Devnetのすべてで有効です。

> ⚠️ **セキュリティ上の注意**
> 委任された権限は、代理人が委任者の名義で自由に使えます。たとえば `Payment` を委任すると、代理人は委任者の資産（XRP・トークン）を**任意の宛先に任意の額だけ**送金できます。
> 信頼できる相手にだけ、必要最小限の権限を委任してください。トークンの発行・償却だけを任せたい場合は、`Payment` ではなく `PaymentMint` / `PaymentBurn` のような粒度の細かい権限を検討してください。

## 👥 登場人物

| 役割 | 環境変数 | 説明 |
|------|---------|------|
| 委任者 | `ISSUER_SEED` | 権限を与える側。トランザクションの `Account` になる |
| 代理人 | `USER_SEED` | 権限を受け取る側。トランザクションに署名し、手数料を支払う |

## 🎯 シナリオ実行コマンドと説明

### 1. 権限の委任
```bash
npx tsx src/xrpl/Delegate/delegateSet.ts
```
委任者が代理人に以下の2つの権限を委任します。実行後、レジャー上の `Delegate` エントリを取得して委任内容を表示します。

- `Payment`: トランザクションタイプ単位の権限（送金を代理で実行できる）
- `AccountDomainSet`: 粒度の細かい権限（AccountSetのうち、Domainの設定だけを代理で実行できる）

### 2. 代理送金
```bash
npx tsx src/xrpl/Delegate/delegatedPayment.ts
```
代理人が委任者の口座から 1 XRP を送金します。
送金額は委任者の残高から引かれ、手数料は代理人が支払います。
送信前に `Delegate` エントリを確認し、`Payment` 権限がなければ送信せずに終了します。

### 3. Domainの代理設定
```bash
npx tsx src/xrpl/Delegate/delegatedAccountDomainSet.ts
```
代理人が委任者のアカウントの `Domain` を `example.com` に設定します。
`AccountSet` そのものは委任できませんが、`AccountDomainSet` を委任すると Domain の設定だけを代理で実行できます。
`SetFlag` や `EmailHash` など、Domain 以外のフィールドを一緒に指定すると `terNO_DELEGATE_PERMISSION` になります。

### 4. 委任の取り消し
```bash
npx tsx src/xrpl/Delegate/delegateRevoke.ts
```
`Permissions` を空配列にした `DelegateSet` を送信し、委任をすべて取り消します。
`Delegate` エントリが削除され、委任者の所有者準備金が解放されます。
取り消し後に `delegatedPayment.ts` を実行すると、送信前の権限確認で終了します。

## 📝 トランザクションの書き方

### DelegateSet（委任者が送信）
```typescript
const tx: DelegateSet = {
  TransactionType: 'DelegateSet',
  Account: issuer.address, // 委任者
  Authorize: user.address, // 代理人
  Permissions: [
    { Permission: { PermissionValue: 'Payment' } },
    { Permission: { PermissionValue: 'AccountDomainSet' } },
  ],
};
const signed = issuer.sign(await client.autofill(tx)); // 委任者が署名
```

- `Permissions` は最大10件です
- 既存の委任がある場合、`Permissions` の内容で**丸ごと置き換え**られます（記載のない権限は取り消されます）
- `Permissions: []` で委任をすべて取り消します（委任が存在しない場合は `tecNO_ENTRY`）

### 委任されたトランザクション（代理人が送信）
```typescript
const tx: Payment = {
  TransactionType: 'Payment',
  Account: issuer.address, // 委任者（送金元）
  Delegate: user.address, // 代理人
  Destination: user.address,
  Amount: xrpToDrops('1'),
};
const signed = user.sign(await client.autofill(tx)); // 代理人が署名
```

- `Account` には委任者、`Delegate` には代理人を指定します
- 署名するのは代理人です（委任者の秘密鍵は不要。委任者が署名すると `tefBAD_AUTH`）
- 手数料は代理人が支払います
- **Sequence は委任者のものが使われます**（代理人の Sequence は進みません）。`autofill` は `Account`（委任者）の Sequence を設定するため、委任者自身と代理人が同時に送信すると Sequence が衝突します
- 委任されたトランザクションはキューに入れられません（すぐに適用できない場合は `telCAN_NOT_QUEUE`）

### 送信前に権限を確認する
権限が不足していると結果は `terNO_DELEGATE_PERMISSION` になります。`ter` で始まる結果はレジャーに記録されないため、`submitAndWait` は `LastLedgerSequence` を過ぎるまで（20秒程度）待ってから失敗します。
サンプルでは、送信前に `ledger_entry` で `Delegate` エントリを取得して権限を確認しています（`src/lib/getDelegatedPermissions.ts`）。

```typescript
const permissions = await getDelegatedPermissions(client, issuer.address, user.address);
if (!permissions.includes('Payment')) {
  // 送信せずに終了
}
```

### 委任の一覧を取得する
委任者が出している委任の一覧は、`account_objects` で `type: 'delegate'` を指定すると取得できます。

```typescript
const response = await client.request({
  command: 'account_objects',
  account: issuer.address,
  type: 'delegate',
});
```

## 🔑 権限の種類

### トランザクションタイプ単位の権限
`Payment`、`TrustSet`、`OfferCreate`、`NFTokenMint` など、トランザクションタイプ名をそのまま指定します。

以下のトランザクションタイプは**委任できません**（アカウントの鍵や権限を変更できるものなど）:
- `AccountSet`、`SetRegularKey`、`SignerListSet`、`AccountDelete`、`DelegateSet`、`Batch`
- Vault / Lending Protocol 関連のトランザクション、疑似トランザクションなど

### 粒度の細かい権限（Granular Permissions）
トランザクションタイプの一部の操作だけを許可する権限です。

| 権限 | 対象トランザクション | 許可される操作 |
|------|-------------------|--------------|
| `TrustlineAuthorize` | TrustSet | トラストラインの承認 |
| `TrustlineFreeze` | TrustSet | トラストラインの凍結 |
| `TrustlineUnfreeze` | TrustSet | トラストラインの凍結解除 |
| `AccountDomainSet` | AccountSet | Domainの設定 |
| `AccountEmailHashSet` | AccountSet | EmailHashの設定 |
| `AccountMessageKeySet` | AccountSet | MessageKeyの設定 |
| `AccountTransferRateSet` | AccountSet | 送金手数料率の設定 |
| `AccountTickSizeSet` | AccountSet | TickSizeの設定 |
| `PaymentMint` | Payment | トークン / MPTの発行（ミント）となる送金 |
| `PaymentBurn` | Payment | トークン / MPTの償却（バーン）となる送金 |
| `MPTokenIssuanceLock` | MPTokenIssuanceSet | MPTのロック |
| `MPTokenIssuanceUnlock` | MPTokenIssuanceSet | MPTのロック解除 |

## ⚠️ よくあるエラー

### xrpl.js が送信前に検出するエラー
以下は `autofill` / `sign` の時点で xrpl.js が `ValidationError` をスローするため、ネットワークには送信されません（`tem` 系の結果コードは返りません）。

| 原因 | 例外メッセージ（抜粋） |
|------|---------------------|
| 委任できない権限（`AccountSet` など）を指定した | `PermissionValue contains a non-delegatable transaction` |
| 自分自身に委任した（`Authorize` = `Account`） | `Authorize and Account must be different` |
| `Permissions` が10件を超えている、または重複している | `Permissions array length cannot be greater than 10` など |
| `Delegate` に `Account` と同じアドレスを指定した | `Account and Delegate addresses cannot be the same` |

### ネットワークが返すエラー
| エラー | 原因 |
|-------|------|
| `tecNO_TARGET` | `Authorize` の代理人アカウントがレジャーに存在しない |
| `tecNO_ENTRY` | 委任が存在しない状態で `Permissions: []` を送信した |
| `terNO_DELEGATE_PERMISSION` | 代理人に必要な権限が委任されていない、または粒度の細かい権限の範囲外のフィールドを含めた（レジャーに記録されず、`LastLedgerSequence` を過ぎると失敗が確定する） |
| `tefBAD_AUTH` | 代理人以外（委任者など）が署名した |

※ 2026/12/09 に Devnet で動作を確認した結果です。

## 🔗 参考リンク

- [XRPL - Permission Delegation（概念）](https://xrpl.org/docs/concepts/accounts/permission-delegation)
- [XRPL - DelegateSet](https://xrpl.org/docs/references/protocol/transactions/types/delegateset)
- [XRPL - Permission Values](https://xrpl.org/docs/references/protocol/data-types/permission-values)
- [XRPL - Delegate（レジャーエントリ）](https://xrpl.org/docs/references/protocol/ledger-data/ledger-entry-types/delegate)

## 📝 注意事項

1. **Amendment要件**: PermissionDelegationV1_1 Amendmentが有効なネットワークでのみ動作します
2. **準備金**: `Delegate` エントリは、委任する権限の数にかかわらず、委任者の所有者準備金を1つ分使用します
3. **代理人のアカウント**: 代理人はレジャー上に存在する（資金提供済みの）アカウントである必要があります
4. **実行順序**: `delegateSet.ts` → `delegatedPayment.ts` / `delegatedAccountDomainSet.ts` → `delegateRevoke.ts` の順に実行してください
5. **このサンプルで扱っていない機能**:
   - 代理人がマルチシグで署名する場合（委任者ではなく、代理人の SignerList で検証されます）
   - Batch の内部トランザクションを代理で送信する場合（`Batch` 自体は委任できません）
   - `PaymentMint` / `PaymentBurn` / `TrustlineAuthorize` など、他の粒度の細かい権限
