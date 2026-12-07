import { NextResponse, type NextRequest } from "next/server";

// Місток зі старої адреси (Vercel) на нову (Cloudflare, BRIDGE_TARGET, напр. https://tictactoe.anytimegames.net).
// Браузер тримає прогрес окремо для кожної адреси, тож сторінки сайту тут віддають маленьку
// сторінку, що читає прогрес гравця (localStorage ttt-*) і анонімний вхід Firebase (IndexedDB)
// і відкриває ту саму сторінку на новій адресі з #ttt-save=… (приймає public/save-transfer.js).
//
// Не чіпає: /embed (гра в новині на play.quartsoft.com), /api (на них досі ходять опубліковані
// білди для порталів), /game, статику. Без BRIDGE_TARGET - нічого не робить. ?bridge=0 - стара
// адреса без переходу (резервна копія прогресу). Пошуковим ботам - звичайний 301.
// Для Cloudflare не збирається (scripts/build-cloudflare.cjs ховає цей файл).

export const config = {
    matcher: ["/((?!api/|api$|embed|game/|game$|_next/|images/|icons/|.*\\.[A-Za-z0-9]+$).*)"],
};

const BOTS = /bot|crawler|spider|slurp|bingpreview|facebookexternalhit|embedly|whatsapp|telegram|discord|preview/i;

const bridgePage = (target: string) => {
    const script = `(function(){var T=${JSON.stringify(target)},items={},done=false;
function go(token){if(done)return;done=true;var hash='';try{var payload={v:1,items:items};if(token)payload.refreshToken=token;
var b=new TextEncoder().encode(JSON.stringify(payload)),bin='';for(var i=0;i<b.length;i+=8192)bin+=String.fromCharCode.apply(null,b.subarray(i,i+8192));
hash='#ttt-save='+btoa(bin).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');}catch(e){hash='';}
location.replace(T+location.pathname+location.search+hash);}
try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf('ttt-')===0&&k!=='ttt-themes-cache-v1')items[k]=localStorage.getItem(k);}}catch(e){}
setTimeout(function(){go(null);},2000);
try{var req=indexedDB.open('firebaseLocalStorageDb');req.onerror=function(){go(null);};
req.onupgradeneeded=function(){try{req.transaction.abort();}catch(e){}};
req.onsuccess=function(){var db=req.result;try{if(!db.objectStoreNames.contains('firebaseLocalStorage')){go(null);return;}
var all=db.transaction('firebaseLocalStorage','readonly').objectStore('firebaseLocalStorage').getAll();
all.onsuccess=function(){var token=null;(all.result||[]).forEach(function(row){var u=row&&row.value;
if(row&&/^firebase:authUser:.*:\\[DEFAULT\\]$/.test(row.fbase_key)&&u&&u.isAnonymous&&u.stsTokenManager&&u.stsTokenManager.refreshToken)token=u.stsTokenManager.refreshToken;});go(token);};
all.onerror=function(){go(null);};}catch(e){go(null);}};}catch(e){go(null);}})();`;
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tic Tac Toe Online</title><meta name="robots" content="noindex"><style>html,body{margin:0;height:100%;background:#1a1208}</style></head><body><script>${script}</script><noscript><a href="${target}">Tic Tac Toe Online</a></noscript></body></html>`;
};

export function middleware(request: NextRequest) {
    const target = process.env.BRIDGE_TARGET?.trim().replace(/\/$/, "");
    if (!target || request.method !== "GET") return NextResponse.next();
    const url = request.nextUrl;
    if (url.searchParams.get("bridge") === "0") return NextResponse.next();
    if (BOTS.test(request.headers.get("user-agent") ?? "")) {
        return NextResponse.redirect(`${target}${url.pathname}${url.search}`, 301);
    }
    return new NextResponse(bridgePage(target), {
        headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'self'",
        },
    });
}
