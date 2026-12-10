/**
 * InnoVerse Games 홈페이지 - 홍보 신청 · 신고 구글 설문지를 한 번에 만드는 스크립트
 *
 * 쓰는 법 (한 번만 실행)
 *  1. https://script.google.com 에 들어가 [새 프로젝트]
 *  2. 처음 있는 글을 모두 지우고 이 파일 내용을 전부 붙여 넣기 → 저장(Ctrl+S)
 *  3. 위쪽 함수 선택이 createInnoverseForms 인지 확인 → [실행]
 *  4. 권한 검토 창이 뜨면 본인 계정을 골라 허용 (설문지 · 스프레드시트를 내 드라이브에 만드는 권한)
 *  5. 아래 [실행 로그]의 '===== 결과 =====' 부분을 복사해서 Claude 에게 알려 주기
 *
 * 두 번 실행하면 설문지가 두 벌 생기니 한 번만 실행한다.
 */

var RULES_URL = 'https://geruvim-eno.github.io/rules.html';

function createInnoverseForms() {
  // 응답을 모을 스프레드시트 (공개하지 않음 - 연락처가 들어 있음)
  var ss = SpreadsheetApp.create('InnoVerse Games 홍보 신청 · 신고 응답');

  var submit = createSubmitForm_();
  submit.form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());

  var report = createReportForm_();
  report.form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());

  SpreadsheetApp.flush();
  Utilities.sleep(3000);
  tidySheets_(ss.getId(), submit.form, report.form);

  // 신고 설문에 게임 이름을 미리 채우는 칸 번호 (entry.숫자)
  var prefill = report.form.createResponse()
    .withItemResponse(report.gameItem.createResponse('ENTRYTEST'))
    .toPrefilledUrl();
  var m = /entry\.(\d+)=ENTRYTEST/.exec(prefill);
  var reportEntry = m ? m[1] : '(찾지 못함)';

  var submitUrl = submit.form.getPublishedUrl();
  try { submitUrl = submit.form.shortenFormUrl(submitUrl); } catch (e) { /* 짧은 주소가 안 되면 긴 주소 */ }

  Logger.log('===== 결과 (여기부터 복사) =====');
  Logger.log('submit=' + submitUrl);
  Logger.log('report=' + report.form.getPublishedUrl());
  Logger.log('reportEntry=' + reportEntry);
  Logger.log('sheet=' + ss.getUrl());
  Logger.log('submitEdit=' + submit.form.getEditUrl());
  Logger.log('reportEdit=' + report.form.getEditUrl());
  Logger.log('===== 결과 끝 =====');
}

function baseSettings_(form) {
  form.setCollectEmail(false);          // 이메일 자동 수집 안 함 (연락처는 선택 질문으로만)
  form.setLimitOneResponsePerUser(false); // 로그인 없이 응답
  form.setAllowResponseEdits(false);
  form.setShowLinkToRespondAgain(false);
  try { form.setRequireLogin(false); } catch (e) { /* 개인 계정은 이 설정이 없음 */ }
  try { form.setPublished(true); } catch (e) { /* 예전 설문지 방식이면 처음부터 공개됨 */ }
  try { form.setAcceptingResponses(true); } catch (e) { }
}

function createSubmitForm_() {
  var form = FormApp.create('InnoVerse Games 게임 홍보 신청');
  form.setDescription(
    '광고할 비용이 없어 게임을 알리기 어려운 개발자를 위한 무료 홍보 공간입니다.\n' +
    '구글 플레이에 올라와 있는, 개인 · 인디 · 소규모 개발사(개발자)의 게임만 받습니다 (출시 · 사전 등록 · 베타 테스터 모집).\n' +
    '신청한 게임은 운영 규정에 맞는지 검토한 뒤 홈페이지에 올라갑니다. 검토 결과에 따라 올라가지 않을 수 있습니다.\n\n' +
    '운영 규정: ' + RULES_URL + '\n' +
    '홈페이지: https://geruvim-eno.github.io/'
  );
  form.setConfirmationMessage(
    '신청해 주셔서 감사합니다! 운영 규정에 맞는지 검토한 뒤 홈페이지에 올립니다. 보통 며칠 안에 처리됩니다.'
  );
  baseSettings_(form);

  form.addTextItem()
    .setTitle('게임 이름')
    .setRequired(true)
    .setValidation(FormApp.createTextValidation()
      .requireTextLengthLessThanOrEqualTo(40)
      .setHelpText('40자 이내로 적어 주세요.')
      .build());

  form.addTextItem()
    .setTitle('개발사 · 개발자 이름')
    .setHelpText('구글 플레이에 보이는 개발자 이름과 같게 적어 주세요.')
    .setRequired(true)
    .setValidation(FormApp.createTextValidation()
      .requireTextLengthLessThanOrEqualTo(40)
      .setHelpText('40자 이내로 적어 주세요.')
      .build());

  form.addMultipleChoiceItem()
    .setTitle('개발 규모')
    .setHelpText('개인 · 인디 · 소규모 개발사의 게임만 받습니다.')
    .setChoiceValues(['개인 개발자', '인디 팀', '소규모 개발사 (직원 10명 안팎)', '그 밖의 회사'])
    .setRequired(true);

  form.addMultipleChoiceItem()
    .setTitle('게임 상태')
    .setChoiceValues(['출시한 게임', '사전 등록 중', '베타 테스터 모집 중'])
    .setRequired(true);

  form.addTextItem()
    .setTitle('구글 플레이 링크')
    .setHelpText('게임 페이지(https://play.google.com/store/apps/details?id=...) 또는 테스트 참여 페이지(https://play.google.com/apps/testing/...) 링크만 받습니다.')
    .setRequired(true)
    .setValidation(FormApp.createTextValidation()
      .requireTextMatchesPattern('\\s*https://play\\.google\\.com/(store/apps/details\\?.*id=|apps/(internaltest/)?testing/).+')
      .setHelpText('구글 플레이 게임 페이지 또는 테스트 참여 페이지 링크를 붙여 넣어 주세요.')
      .build());

  form.addListItem()
    .setTitle('장르')
    .setChoiceValues(['액션', '어드벤처', '아케이드', '보드', '카드', '캐주얼', '교육', '음악', '퍼즐', '레이싱',
                      '롤플레잉', '시뮬레이션', '스포츠', '전략', '퀴즈', '기타'])
    .setRequired(true);

  form.addTextItem()
    .setTitle('한 줄 소개 (60자 이내)')
    .setHelpText('홈페이지 카드에 그대로 보입니다. 링크 · 연락처 · 광고 문구는 넣지 마세요.')
    .setRequired(true)
    .setValidation(FormApp.createTextValidation()
      .requireTextLengthLessThanOrEqualTo(60)
      .setHelpText('60자 이내로 적어 주세요.')
      .build());

  form.addParagraphTextItem()
    .setTitle('자세한 소개')
    .setHelpText('검토할 때 참고합니다. 사전 등록 · 베타 테스트라면 일정이나 참여 방법을 적어 주세요.')
    .setValidation(FormApp.createParagraphTextValidation()
      .requireTextLengthLessThanOrEqualTo(1000)
      .setHelpText('1000자 이내로 적어 주세요.')
      .build());

  form.addTextItem()
    .setTitle('연락받을 이메일 (선택)')
    .setHelpText('검토 결과나 문제를 알려 드릴 때만 씁니다. 공개하지 않고, 검토가 끝나고 1년 뒤 지웁니다.')
    .setValidation(FormApp.createTextValidation()
      .requireTextIsEmail()
      .setHelpText('이메일 주소 형식으로 적어 주세요.')
      .build());

  form.addCheckboxItem()
    .setTitle('운영 규정 동의')
    .setHelpText('이노버스게임즈는 게임 정보를 올릴 공간만 제공합니다. 게임 서비스 · 사전 등록 · 베타 테스트에 관한 모든 책임은 개발자에게 있습니다.\n운영 규정: ' + RULES_URL)
    .setChoiceValues(['운영 규정(특히 7. 책임의 한계)을 읽었고 동의합니다'])
    .setRequired(true);

  return { form: form };
}

function createReportForm_() {
  var form = FormApp.create('InnoVerse Games 게임 신고');
  form.setDescription(
    '홈페이지에 올라온 게임 가운데 운영 규정에 맞지 않는 게임을 알려 주세요. 확인한 뒤 필요하면 내립니다.\n' +
    '운영 규정: ' + RULES_URL
  );
  form.setConfirmationMessage('알려 주셔서 감사합니다. 확인한 뒤 필요하면 내리겠습니다.');
  baseSettings_(form);

  var gameItem = form.addTextItem()
    .setTitle('신고할 게임')
    .setRequired(true);

  form.addMultipleChoiceItem()
    .setTitle('신고 이유')
    .setChoiceValues(['게임이 아님', '링크가 열리지 않음', '성인 · 선정적 내용', '도박 · 사행성', '베낀 게임',
                      '사기 · 악성 코드 의심', '대형 게임사 게임', '사전 등록 · 베타 관련 문제'])
    .showOtherOption(true)
    .setRequired(true);

  form.addParagraphTextItem()
    .setTitle('자세한 내용')
    .setValidation(FormApp.createParagraphTextValidation()
      .requireTextLengthLessThanOrEqualTo(1000)
      .setHelpText('1000자 이내로 적어 주세요.')
      .build());

  return { form: form, gameItem: gameItem };
}

// 응답 시트 이름을 정리하고, 맨 오른쪽에 '처리' 칸(검토 결과를 적는 곳)을 만든다
function tidySheets_(ssId, submitForm, reportForm) {
  var ss = SpreadsheetApp.openById(ssId);
  var sheets = ss.getSheets();
  var submitId = submitForm.getId(), reportId = reportForm.getId();
  sheets.forEach(function (sh, i) {
    var url = sh.getFormUrl();
    if (!url) return;
    var name = url.indexOf(submitId) >= 0 ? '홍보 신청' : url.indexOf(reportId) >= 0 ? '신고' : '';
    if (name) { try { sh.setName(name); } catch (e) { } }
    var last = Math.max(sh.getLastColumn(), 1);
    sh.getRange(1, last + 1).setValue('처리').setFontWeight('bold').setBackground('#f0b44c');
    sh.setFrozenRows(1);
  });
  // 처음 생긴 빈 시트는 지운다
  ss.getSheets().forEach(function (sh) {
    if (!sh.getFormUrl() && ss.getSheets().length > 1 && sh.getLastRow() === 0) ss.deleteSheet(sh);
  });
}

/**
 * 비공개 테스트 신청 설문 만들기 (2026-12-10 추가)
 * 홈페이지에서 비공개 테스트 게임을 누르고 구글 이메일을 적으면 이 설문으로 들어간다.
 * 쓰는 법: 위와 같이 붙여 넣은 뒤, 위쪽 함수 선택을 createTesterForm 으로 바꾸고 [실행] → 실행 로그의 결과를 Claude 에게 알려 주기.
 * 한 번만 실행한다 (두 번 실행하면 두 벌 생김).
 */
function createTesterForm() {
  var ss = SpreadsheetApp.create('InnoVerse Games 비공개 테스트 신청 응답');

  var form = FormApp.create('InnoVerse Games 비공개 테스트 신청');
  form.setDescription(
    '이노버스게임즈 비공개 테스트에 참여할 구글 계정 이메일을 받습니다. 보통은 홈페이지(https://geruvim-eno.github.io/)에서 게임을 눌러 신청합니다.\n' +
    '모으는 것: 구글 계정 이메일 · 신청한 게임 / 쓰는 곳: 구글 플레이 비공개 테스터 등록 / 보관: 테스트가 끝나면 지웁니다.'
  );
  form.setConfirmationMessage('신청했어요! 테스터로 등록되면 구글 플레이에서 받을 수 있습니다.');
  baseSettings_(form);

  var gameItem = form.addTextItem().setTitle('신청한 게임').setRequired(true);
  var emailItem = form.addTextItem()
    .setTitle('구글 계정 이메일')
    .setHelpText('플레이 스토어에 로그인한 구글 계정')
    .setRequired(true)
    .setValidation(FormApp.createTextValidation()
      .requireTextIsEmail()
      .setHelpText('이메일 주소 형식으로 적어 주세요.')
      .build());

  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  SpreadsheetApp.flush();
  Utilities.sleep(3000);
  ss.getSheets().forEach(function (sh) {
    if (sh.getFormUrl()) {
      try { sh.setName('테스트 신청'); } catch (e) { }
      var last = Math.max(sh.getLastColumn(), 1);
      sh.getRange(1, last + 1).setValue('처리').setFontWeight('bold').setBackground('#f0b44c');
      sh.setFrozenRows(1);
    }
  });
  ss.getSheets().forEach(function (sh) {
    if (!sh.getFormUrl() && ss.getSheets().length > 1 && sh.getLastRow() === 0) ss.deleteSheet(sh);
  });

  // 홈페이지가 응답을 보낼 칸 번호 (entry.숫자)
  var url = form.createResponse()
    .withItemResponse(gameItem.createResponse('GAMETEST'))
    .withItemResponse(emailItem.createResponse('mailtest@example.com'))
    .toPrefilledUrl();
  var g = /entry\.(\d+)=GAMETEST/.exec(url), m = /entry\.(\d+)=mailtest/.exec(url);

  Logger.log('===== 결과 (여기부터 복사) =====');
  Logger.log('tester=' + form.getPublishedUrl());
  Logger.log('gameEntry=' + (g ? g[1] : '(찾지 못함)'));
  Logger.log('emailEntry=' + (m ? m[1] : '(찾지 못함)'));
  Logger.log('sheet=' + ss.getUrl());
  Logger.log('testerEdit=' + form.getEditUrl());
  Logger.log('===== 결과 끝 =====');
}
