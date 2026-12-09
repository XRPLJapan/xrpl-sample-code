import type { Client, IssuedCurrencyAmount, LedgerEntry } from 'xrpl';

/**
 * エスクローの種類
 * - xrp: 通常のXRPエスクロー（Conditionなし）
 * - conditional: 条件付きXRPエスクロー（Conditionあり）
 * - token: トークン（IOU）エスクロー
 * - anyXrp: XRPエスクロー全般（Conditionの有無を問わない。期限切れ後のキャンセルなどで使用）
 */
export type EscrowKind = 'xrp' | 'conditional' | 'token' | 'anyXrp';

/** XRPエスクロー（Amountはdrops単位の文字列） */
export type XrpEscrow = LedgerEntry.Escrow;

/** トークンエスクロー（AmountはIOUのオブジェクト） */
export type TokenEscrow = Omit<LedgerEntry.Escrow, 'Amount'> & {
  Amount: IssuedCurrencyAmount;
};

/**
 * 指定した種類のエスクローのうち、最も新しいもの（最後に更新されたもの）を取得する
 *
 * account_objects の結果は作成順に並ぶとは限らず、種類も混在するため、
 * 種類で絞り込んだうえで PreviousTxnLgrSeq が最大のものを選ぶ
 *
 * @param client - 接続済みのXRPLクライアント
 * @param account - エスクローの作成者（送信者）のアドレス
 * @param kind - エスクローの種類
 * @returns 見つかったエスクロー（index付き）。存在しない場合は undefined
 */
export async function findLatestEscrow(
  client: Client,
  account: string,
  kind: 'token',
): Promise<TokenEscrow | undefined>;
export async function findLatestEscrow(
  client: Client,
  account: string,
  kind: 'xrp' | 'conditional' | 'anyXrp',
): Promise<XrpEscrow | undefined>;
export async function findLatestEscrow(
  client: Client,
  account: string,
  kind: EscrowKind,
): Promise<XrpEscrow | TokenEscrow | undefined> {
  const response = await client.request({
    command: 'account_objects',
    account,
    type: 'escrow',
    ledger_index: 'validated',
  });

  // xrpl.js の Escrow 型は Amount が文字列のみのため、トークンエスクローも扱えるよう unknown で判定する
  const escrows = response.result.account_objects as unknown as (
    | XrpEscrow
    | TokenEscrow
  )[];

  const matched = escrows.filter((escrow) => {
    const isXrp = typeof escrow.Amount === 'string';
    if (kind === 'token') {
      return !isXrp;
    }
    if (kind === 'anyXrp') {
      return isXrp;
    }
    // XRPエスクローは Condition の有無で通常 / 条件付きを区別する
    return isXrp && (kind === 'conditional') === Boolean(escrow.Condition);
  });

  matched.sort((a, b) => b.PreviousTxnLgrSeq - a.PreviousTxnLgrSeq);
  return matched[0];
}
