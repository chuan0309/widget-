/* 會轉的產品動畫：自己解碼、自己畫，每次螢幕更新剛好前進一格。
   不用 <video>：它照自己的時鐘走，跟螢幕更新對不齊，60 格的影片在 60Hz 上也會一直停一下、跳一下。
   檔案是 IVF（VP9，60 格／秒），上半是顏色（已乘透明度）、下半是透明度；轉完一圈回到第一格就停住。 */
(() => {
  const FPS = 60, AHEAD = 10;
  function parseIvf(buf) {
    const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), frames = [];
    if (v.getUint32(0) !== 0x444b4946) throw new Error("not ivf"); // "DKIF"
    for (let p = v.getUint16(6, true); p + 12 <= buf.byteLength;) {
      const n = v.getUint32(p, true);
      frames.push(buf.subarray(p + 12, p + 12 + n));
      p += 12 + n;
    }
    return { w: v.getUint16(12, true), h: v.getUint16(14, true), frames };
  }
  // 這次螢幕更新該前進幾格：很接近整數就當整數（59.94Hz 也不會累積誤差），電腦頓很久就只走一格、不要跳
  window.spinStep = (dt) => {
    const n = dt * FPS / 1000, r = Math.round(n);
    return n > 3 ? 1 : r && Math.abs(n - r) < .06 * r ? r : n;
  };
  function makeGl(canvas) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
    if (!gl) throw new Error("no webgl2");
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, `#version 300 es
      out vec2 p; void main(){ p=vec2(gl_VertexID&1,gl_VertexID>>1); gl_Position=vec4(p*2.-1.,0,1); }`],
    [gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float; in vec2 p; out vec4 o; uniform sampler2D t;
      void main(){ vec2 q=vec2(p.x,(1.-p.y)*.5); float a=texture(t,q+vec2(0,.5),-.5).r; a=clamp((a-.012)/.976,0.,1.);
        o=vec4(min(texture(t,q,-.5).rgb,vec3(a)),a); }`]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("shader");
    gl.useProgram(prog);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [["WRAP_S", "CLAMP_TO_EDGE"], ["WRAP_T", "CLAMP_TO_EDGE"], ["MAG_FILTER", "LINEAR"], ["MIN_FILTER", "LINEAR_MIPMAP_LINEAR"]])
      gl.texParameteri(gl.TEXTURE_2D, gl["TEXTURE_" + k], gl[v]);
    return gl;
  }
  /* 回傳 { ready, done, ended, play, stop, stats }；done 在轉完一圈時完成、ended 說轉完了沒；ready 等到第一格畫好才完成，任何一步失敗就 reject（外面改用畫的圖） */
  // group：並排的幾支動畫傳同一個陣列，有一支還沒解碼好就一起等，角度永遠一樣
  window.createSpin = (canvas, load, group = []) => {
    let gl, dec, raf = 0, stopped = false, clip, fed = 0, newest = 0, at = 0, last = 0, queue = [], fail, finish;
    const stats = { drawn: 0, held: 0, late: 0 };
    let ended = false;
    const broken = new Promise((_, no) => { fail = no; });
    broken.catch(() => {});
    const done = new Promise((ok) => { finish = ok; });
    const feed = () => {
      while (!stopped && fed <= clip.frames.length && dec.state === "configured" && queue.length + dec.decodeQueueSize < AHEAD) {
        const i = fed % clip.frames.length; // 最後多解一次第一格，停在正面
        dec.decode(new EncodedVideoChunk({ type: i ? "delta" : "key", timestamp: fed++, data: clip.frames[i] }));
      }
    };
    const draw = (f) => {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      stats.drawn++;
    };
    const tick = (t) => {
      if (stopped) return;
      raf = requestAnimationFrame(tick);
      const next = at + (last ? window.spinStep(t - last) : 0);
      if (last && t - last > 40) stats.late++;
      last = t;
      const end = clip.frames.length, want = Math.min(end, Math.floor(next + 1e-3));
      if (want > Math.floor(at + 1e-3)) {
        // 還沒解碼到就停在原地等，不要硬跳
        if (group.some((p) => !p.has(want))) { stats.held++; feed(); return; }
        while (queue[0].timestamp < want) queue.shift().close();
        const f = queue.shift();
        draw(f); f.close();
      }
      at = next;
      if (want === end) { cancelAnimationFrame(raf); dec.close(); ended = true; finish(); return; }
      feed();
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(raf);
      queue.forEach((f) => f.close()); queue = [];
      if (dec && dec.state !== "closed") dec.close();
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    };
    const start = async () => {
      clip = parseIvf(new Uint8Array(await load()));
      if (stopped) return;
      canvas.width = Math.round(canvas.clientWidth * devicePixelRatio) || clip.w;
      canvas.height = Math.round(canvas.clientHeight * devicePixelRatio) || clip.h / 2;
      gl = makeGl(canvas);
      gl.viewport(0, 0, canvas.width, canvas.height);
      await new Promise((ok) => {
        dec = new VideoDecoder({
          output: (f) => {
            if (stopped) return f.close();
            newest = f.timestamp;
            if (f.timestamp === 0) { draw(f); f.close(); ok(); } else queue.push(f);
          },
          error: fail,
        });
        dec.configure({ codec: "vp09.00.31.08", codedWidth: clip.w, codedHeight: clip.h, hardwareAcceleration: "prefer-software", optimizeForLatency: true,
          colorSpace: { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false } });
        feed();
      });
    };
    const ready = Promise.race([start(), broken]).catch((e) => { stop(); throw e; });
    const player = { ready, broken, done, has: (n) => stopped || newest >= n, get ended() { return ended; }, stats, stop, play: () => { if (!stopped && !raf) raf = requestAnimationFrame(tick); } };
    group.push(player);
    return player;
  };
})();
