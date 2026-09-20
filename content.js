var handleNicoRepoPageFlg = false;  // ニコレポ画面の判定フラグ
var handleVideoPageFlg = false;     // 動画画面の判定フラグ
var etcPageFlg = false;             // その他画面判定フラグ


/**
 * ダークモード表示にするためのCSS
 */
function applyDarkMode() {

    const blacModeBackgroundColor = '#252525';  // 背景色（ブラック）
    const blacModeWhiteColor = '#ffffff';  // 文字色（白）
    const blacModeBlueColor = '#007fff';  // 文字色（青）
    const blacModeRedColor = '#ff00ff';  // 文字色（赤）

    /**
     * フォロー新着
     */
    // 背景黒、文字白
    $('.BaseLayout, .NC-Tab, .UserDetailsHeader, .UserPage-header, .UserDetailsHeader-nickname, .ModalActionButton').css({
        "background-color": blacModeBackgroundColor,
        'color': blacModeWhiteColor
    });

    // 背景青色（選択時）
    $('.SubMenuLink-link_active').css({
        'background-color': blacModeBlueColor
    });


    // 背景黒、文字白、枠線
    $('.TimelineItem-content, .TimelineItem-contentBody, .simplebar-content').css({
        'background': blacModeBackgroundColor,
        'color': blacModeWhiteColor,
        'border': '0.5px solid white'
    });

    // 背景黒、文字白、枠線(下線)
    $('.MainMenuContainer-menu').css({
        'background': blacModeBackgroundColor,
        'color': blacModeWhiteColor,
        'border-bottom': '0.5px solid white'
    });

    // 文字白
    $('.SubMenuLink-label, .SubMenuHeader-title, .TimelineActorFilterButton-button, .TimelineActorFilterButton-button_selected, .TimelineItem-senderName, .TimelineItem-activityMessage, .TimelineSideContainer-linkButton').css({
        'color': blacModeWhiteColor
    });

    // 文字赤
    $('.TimelineItem-activityCreatedAt').css({
        'color': blacModeRedColor
    });

    /**
     * 履歴
     */
    // 文字白
    $('.NC-VideoMediaObjectOwnerInfo-link, .NC-MediaObject, .NC-MediaObjectTitle').css({
        'color': blacModeWhiteColor
    });

}

// HTMLの構造が読み込み完了した時点で発火
$(document).ready(function () {
    applyDarkMode();

    var currentURL = window.location.href;
    // console.log("background.js 動作");
    // ニコレポ画面の判定
    if (currentURL.includes("/my")) {
        // console.log("ニコレポ画面です");
        // ニコレポ画面用の処理
        handleNicoRepoPageFlg = true;

        // 動画画面の判定
    } else if (currentURL.includes("/watch")) {
        // console.log("動画画面です");
        // 動画画面用の処理
        handleVideoPageFlg = true;
        //広告のロードが遅いため、ずらして発火
        setTimeout(function () {
            autoOpenOnDisplay();
        }, 5000);  // 5秒後に発火


    } else {
        console.log("その他のページです");
        // その他のページ用の処理
        etcPageFlg = true;
    }
});

/**
 * 現在の画面でマウスカーソルを動かした際に各画面処理を動作
 */
$(document).on('mouseover', function (e) {

    // ニコレポ画面の判定
    if (handleNicoRepoPageFlg === true) {

        // console.log("ニコレポ画面用です");
        // ニコレポ画面用の処理
        handleNicoRepoPage();
        applyDarkMode();

        // 動画画面の判定
    } else if (handleVideoPageFlg === true) {
        // console.log("動画画面です");
        // 動画画面用の処理
        handleVideoPage();

    } else if (etcPageFlg === true) {
        // console.log("その他のページです");
        // その他のページ用の処理
    } else {
        console.log("判定無し");
    }
});

/**
 * ニコレポ画面用の処理
 */
function handleNicoRepoPage() {
    // ニコレポ画面用のコード
    $(window).on('scroll', function () {
        // ページのスクロール位置
        var scrollPosition = $(window).scrollTop() + $(window).height();

        // ドキュメントの高さ
        var documentHeight = $(document).height() - 2500;  //ロード時間を加味して、下部到達前に動作させる

        // ページの一番下に到達したかを判定
        if (scrollPosition > documentHeight) {
            // console.log('画面下部に到達しました！');
            $('.Timeline-more').click(); // ボタンのクラスをクリック
        }
    });
}

/**
 * 動画再生画面の動画画面上で音量調節する処理
 */
// スロットリングのためのタイムアウト
let throttleTimeout = null;
const throttleDelay = 0.2; // ミリ秒単位での遅延時間

let volumeWheelInitialized = false;

// 動画画面上での処理
function handleVideoPage() {

    if (volumeWheelInitialized) return;

    var videoPlayer = $('video');

    if (videoPlayer.length === 0) return;

    var volumeSlider = document.querySelector('[role="slider"][aria-label="volume"]');

    if (!volumeSlider) return;

    // video要素の上には別要素(コントロールUI等)が重なっており、
    // video自体はwheelイベントを受け取れない構造のため、
    // videoとvolumeSliderの共通の祖先(プレイヤー全体のコンテナ)にリスナーを付ける
    var playerContainer = videoPlayer[0];
    while (playerContainer && !playerContainer.contains(volumeSlider)) {
        playerContainer = playerContainer.parentElement;
    }

    if (!playerContainer) return;

    volumeWheelInitialized = true;

    $(playerContainer).on('wheel', function (event) {

        // 音量スライダー自体の上のホイールはNicoNico本来の処理に任せる(既に正常動作するため)
        if (volumeSlider.contains(event.target)) return;

        event.preventDefault();

        if (throttleTimeout) return;

        throttleTimeout = setTimeout(() => {
            throttleTimeout = null;
        }, throttleDelay);

        // フォーカスしてから送らないとNicoNico側のキー処理が発火しない
        volumeSlider.focus();

        var key = event.originalEvent.deltaY < 0 ? 'ArrowUp' : 'ArrowDown';
        var keyCode = event.originalEvent.deltaY < 0 ? 38 : 40;

        var volumeKeyEvent = new KeyboardEvent('keydown', {
            key: key,
            keyCode: keyCode,
            code: key,
            which: keyCode,
            bubbles: true,
            cancelable: true
        });

        volumeSlider.dispatchEvent(volumeKeyEvent);
    });
}

/**
 * 画面表示時に自動で開く処理
 */
function autoOpenOnDisplay() {

    // コメントリスト上の広告を閉じる処理
    // コメントリスト上の広告を取得
    const commentOnAd = $('[aria-label="Close"]');

    // コメントリストの上に広告があった場合閉じる
    if (commentOnAd) {
        commentOnAd.click();  // ボタンを閉じる
    }

    // コメントリストを自動で開く処理
    const commentList = $('[aria-label="コメントリスト を開閉する"]');

    // コメントリストが展開中のクラスを取得
    const commentListisOpen = $('[class~="h_100%"][class~="bg-c_layer"][class~="surfaceHighEm"][class~="bd-t_m"][class~="bd-c_border"][class~="highEm"][class~="d_flex"][class~="flex-d_column"]');

    // コメントリストが展開済みか判定
    if (commentListisOpen.length === 0) {
        // コメントリスト
        if (commentList.length > 0) {
            commentList.click();  // コメントリストを展開する
            console.log("autoOpenOnDisplay  動作");
        }
    }

}