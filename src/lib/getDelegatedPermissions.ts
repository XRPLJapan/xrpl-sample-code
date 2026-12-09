import { type Client, type LedgerEntry, RippledError } from 'xrpl';

/**
 * 委任者（delegator）が代理人（delegate）に委任している権限の一覧を取得する
 *
 * 委任されたトランザクションが権限不足の場合、結果は terNO_DELEGATE_PERMISSION になり、
 * レジャーに記録されないため submitAndWait は LastLedgerSequence を過ぎるまで待ってから失敗する。
 * 送信前にこの関数で権限を確認すると、すぐに失敗を検知できる。
 *
 * @param client - 接続済みのXRPLクライアント
 * @param delegator - 委任者のアドレス
 * @param delegate - 代理人のアドレス
 * @returns 委任されている権限名の配列（委任が存在しない場合は空配列）
 */
export async function getDelegatedPermissions(
  client: Client,
  delegator: string,
  delegate: string,
): Promise<string[]> {
  try {
    const response = await client.request({
      command: 'ledger_entry',
      delegate: {
        account: delegator,
        authorize: delegate,
      },
      ledger_index: 'validated',
    });
    const entry = response.result.node as LedgerEntry.Delegate | undefined;
    return (entry?.Permissions ?? []).map((p) => p.Permission.PermissionValue);
  } catch (error) {
    // Delegateエントリが存在しない場合は entryNotFound エラーになる
    if (
      error instanceof RippledError &&
      (error.data as { error?: string } | undefined)?.error === 'entryNotFound'
    ) {
      return [];
    }
    throw error;
  }
}
