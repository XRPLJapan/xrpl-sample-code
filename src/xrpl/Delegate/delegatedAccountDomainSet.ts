import {
  type AccountSet,
  Client,
  convertHexToString,
  convertStringToHex,
  Wallet,
} from 'xrpl';
import { env } from '../../config/env';
import { getNetworkUrl } from '../../config/network';
import { getDelegatedPermissions } from '../../lib/getDelegatedPermissions';
import { logExplorerUrl } from '../../lib/logger';
import { validateTransactionResult } from '../../lib/validateTransaction';

/**
 * 粒度の細かい権限（AccountDomainSet）を使って、User（代理人）がIssuer（委任者）のDomainを設定する
 *
 * 事前に delegateSet.ts を実行して、AccountDomainSet 権限を委任しておく必要があります。
 *
 * AccountSet そのものは委任できませんが、AccountDomainSet を委任すると
 * 「Domainフィールドだけを設定するAccountSet」を代理で送信できます。
 * Domain以外のフィールドやフラグ（SetFlagなど）を含めると、権限不足で失敗します。
 */
export async function delegatedAccountDomainSet(): Promise<boolean> {
  // ネットワーク設定
  const network = getNetworkUrl();
  const client = new Client(network.ws);

  try {
    // ウォレット作成
    const issuer = Wallet.fromSeed(env.ISSUER_SEED); // 委任者
    const user = Wallet.fromSeed(env.USER_SEED); // 代理人

    // XRPLネットワークに接続
    await client.connect();

    const domain = 'example.com';

    console.log('🌐 代理人がIssuerのDomainを設定します...');
    console.log(`委任者: ${issuer.address}`);
    console.log(`代理人: ${user.address}`);
    console.log(`設定するDomain: ${domain}`);

    // 送信前に権限を確認する（権限不足のまま送信すると結果の確定まで待たされるため）
    const permissions = await getDelegatedPermissions(
      client,
      issuer.address,
      user.address,
    );
    if (!permissions.includes('AccountDomainSet')) {
      console.error('❌ AccountDomainSet権限が委任されていません');
      console.error(
        `💡 ヒント: 現在の権限: [${permissions.join(', ')}]。先に delegateSet.ts を実行してください`,
      );
      return false;
    }

    // Domainだけを設定するAccountSet
    // SetFlag や EmailHash など Domain 以外のフィールドを含めると terNO_DELEGATE_PERMISSION になる
    const tx: AccountSet = {
      TransactionType: 'AccountSet',
      Account: issuer.address, // 委任者（設定を変更されるアカウント）
      Delegate: user.address, // 代理人
      Domain: convertStringToHex(domain), // Domainは16進数で指定
    };

    // トランザクションの自動入力（手数料、シーケンス番号など）
    const prepared = await client.autofill(tx);

    // 代理人が署名
    const signed = user.sign(prepared);

    // トランザクションを送信して結果を待機
    const result = await client.submitAndWait(signed.tx_blob);

    // トランザクション結果を確認（tesSUCCESS以外はエラーをスロー）
    validateTransactionResult(result);

    console.log('✅ Domainの代理設定が完了しました');

    // 委任者のアカウント情報を確認
    const accountInfo = await client.request({
      command: 'account_info',
      account: issuer.address,
      ledger_index: 'validated',
    });
    const domainHex = accountInfo.result.account_data.Domain;
    console.log(
      `📋 委任者のDomain: ${domainHex ? convertHexToString(domainHex) : '(未設定)'}`,
    );

    // エクスプローラーで確認できるURLを表示
    logExplorerUrl(result.result.hash);

    return true;
  } catch (error) {
    console.error('❌ エラーが発生しました:', error);

    // よくあるエラーメッセージの説明
    if (error instanceof Error) {
      if (
        error.message.includes('tecNO_DELEGATE_PERMISSION') ||
        error.message.includes('terNO_DELEGATE_PERMISSION')
      ) {
        console.error(
          '💡 ヒント: AccountDomainSet権限が委任されていないか、Domain以外のフィールドが含まれています',
        );
      }
    }

    return false;
  } finally {
    // 接続を終了
    await client.disconnect();
  }
}

// スクリプトが直接実行された場合の処理
if (import.meta.url === `file://${process.argv[1]}`) {
  delegatedAccountDomainSet().then((success) => {
    if (!success) {
      process.exit(1);
    }
  });
}
