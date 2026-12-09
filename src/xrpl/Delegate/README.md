# Delegate（Permission Delegation）

XRPLで、あるアカウント（委任者）が別のアカウント（代理人）にトランザクションの送信権限を委任するスクリプト集です。
代理人は、委任者の秘密鍵を共有されることなく、委任された範囲のトランザクションを委任者の代わりに送信できます。

- **DelegateSet**: 代理人に権限を委任する（Permissionsを空にすると、委任をすべて取り消す）
- **委任されたトランザクション**: 代理人が `Delegate` フィールドを付けて、委任者の代わりに送信する

**注意:** 2026/12/09 現在、PermissionDelegationV1_1 AmendmentはMainnet / Testnet / Devnetのすべてで有効です。

## 👥 登場人物

| 役割 | 環境変数 | 説明 |
|------|---------|------|
| 委任者 | `ISUEER_SEED` | 権限を与える側。トランザクションの `Account` になる |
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

### 3. Domainの代理設定
```bash
npx tsx src/xrpl/Delegate/delegatedAccountDomainSet.ts
```
代理人が委任者のアカウントの `Domain` を `example.com` に設定します。
`AccountSet` そのものは委任できませんが、`AccountDomainSet` を委任すると Domain の設定だけを代理で実行できます。

### 4. 委任の取り消し
```bash
npx tsx src/xrpl/Delegate/delegateRevoke.ts
```
`Permissions` を空配列にした `DelegateSet` を送信し、委任をすべて取り消します。
`Delegate` エントリが削除され、委任者の所有者準備金が解放されます。
取り消し後に `delegatedPayment.ts` を実行すると、`terNO_DELEGATE_PERMISSION` で失敗します。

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
- 署名するのは代理人です（委任者の秘密鍵は不要）
- 手数料は代理人が支払います
- 委任されたトランザクションはキューに入れられません（すぐに適用できない場合は `telCAN_NOT_QUEUE`）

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

| エラー | 原因 |
|-------|------|
| `tecNO_TARGET` | `Authorize` の代理人アカウントがレジャーに存在しない |
| `tecNO_ENTRY` | 委任が存在しない状態で `Permissions: []` を送信した |
| `temARRAY_TOO_LARGE` | `Permissions` が10件を超えている |
| `temMALFORMED` | 自分自身への委任、権限の重複、委任できない権限が含まれている |
| `temBAD_SIGNER` | `Delegate` に `Account` と同じアドレスを指定した |
| `terNO_DELEGATE_PERMISSION` | 代理人に必要な権限が委任されていない |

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
