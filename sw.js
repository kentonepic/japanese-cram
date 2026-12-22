/* Japanese Cram offline support: keeps a copy of the app on this device. */
var CACHE = "japanese-cram-v3";
var SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./kanji/app.mjs", "./kanji/engine.mjs", "./kanji/official.mjs", "./kanji/style.css", "./kanji/data-01.json", "./kanji/data-02.json", "./kanji/data-03.json", "./kanji/data-04.json", "./kanji/data-05.json", "./kanji/data-06.json", "./kanji/data-07.json", "./kanji/data-08.json", "./kanji/data-09.json", "./kanji/data-10.json", "./kanji/data-11.json", "./kanji/data-12.json"];
self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return c.addAll(SHELL); }).then(function(){ return self.skipWaiting(); }));
});
self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){ return Promise.all(keys.filter(function(k){ return k !== CACHE; }).map(function(k){ return caches.delete(k); })); }).then(function(){ return self.clients.claim(); }));
});
function fromNetwork(req, ms){
  return new Promise(function(resolve, reject){
    var timer = setTimeout(function(){ reject(new Error("timeout")); }, ms);
    fetch(req).then(function(res){ clearTimeout(timer); resolve(res); }, function(err){ clearTimeout(timer); reject(err); });
  });
}
self.addEventListener("fetch", function(e){
  var req = e.request, url = new URL(req.url);
  if (req.method !== "GET") return;
  if (url.origin === self.location.origin){
    /* the app itself: newest copy when online, saved copy when offline or slow */
    e.respondWith(fromNetwork(req, 4000).then(function(res){
      if (res && res.ok){ var copy = res.clone(); caches.open(CACHE).then(function(c){ c.put(req, copy); }); }
      return res;
    }).catch(function(){ return caches.match(req, {ignoreSearch:true}).then(function(hit){ return hit || caches.match("./index.html"); }); }));
    return;
  }
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com"){
    /* fonts: saved copy first, refreshed in the background */
    e.respondWith(caches.open(CACHE).then(function(c){ return c.match(req).then(function(hit){
      var net = fetch(req).then(function(res){ if (res && (res.ok || res.type === "opaque")) c.put(req, res.clone()); return res; }).catch(function(){ return hit; });
      return hit || net;
    }); }));
  }
});
