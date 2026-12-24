// 藍牙通知用的裝置插圖：白色、有光影的立體產品圖（像去背的產品照，但是自己畫的）
// deviceArt(type) → <svg>，type 跟 devices.js 的 deviceType() 一樣
(() => {
  const gradients = {
    "da-w": `<linearGradient id="da-w" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#eceef2"/><stop offset="1" stop-color="#c3c8d0"/>
    </linearGradient>`,
    "da-w2": `<linearGradient id="da-w2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d4d8de"/>
    </linearGradient>`,
    "da-k": `<linearGradient id="da-k" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#3b3e45"/><stop offset="1" stop-color="#16181c"/>
    </linearGradient>`,
    "da-wave": `<linearGradient id="da-wave" x1="0" y1="1" x2="1" y2="0">
      <stop stop-color="#1344ca"/><stop offset=".55" stop-color="#2198ff"/><stop offset="1" stop-color="#91faff"/>
    </linearGradient>`,
    "da-ice": `<linearGradient id="da-ice" x1="0" y1="0" x2=".3" y2="1">
      <stop stop-color="#deffff"/><stop offset=".36" stop-color="#75cfff"/><stop offset=".74" stop-color="#454dec"/><stop offset="1" stop-color="#180859"/>
    </linearGradient>`,
    "da-flare": `<linearGradient id="da-flare" x1="0" y1="0" x2=".85" y2="1">
      <stop stop-color="#ffdc92"/><stop offset=".34" stop-color="#ff7850"/><stop offset=".68" stop-color="#b02465"/><stop offset="1" stop-color="#381551"/>
    </linearGradient>`,
    "da-rim": `<linearGradient id="da-rim" x2=".12" y2="1">
      <stop stop-color="#c6d3e4"/><stop offset=".2" stop-color="#67758a"/><stop offset=".8" stop-color="#454f61"/><stop offset="1" stop-color="#acbacb"/>
    </linearGradient>`,
    "da-shadow": `<radialGradient id="da-shadow">
      <stop stop-color="#08152c" stop-opacity=".26"/><stop offset="1" stop-color="#08152c" stop-opacity="0"/>
    </radialGradient>`,
    "da-metal": `<linearGradient id="da-metal" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f4f5f7"/><stop offset=".5" stop-color="#b9bec7"/><stop offset="1" stop-color="#8b919b"/>
    </linearGradient>`,
    "da-silver": `<linearGradient id="da-silver" x2="1" y2=".15">
      <stop stop-color="#99a2b0"/><stop offset=".16" stop-color="#fff"/><stop offset=".48" stop-color="#dce1e9"/><stop offset="1" stop-color="#959daa"/>
    </linearGradient>`,
    "da-ceramic": `<radialGradient id="da-ceramic" cx=".31" cy=".21" r=".85">
      <stop stop-color="#fff"/><stop offset=".62" stop-color="#f1f5fa"/><stop offset="1" stop-color="#bcc4d0"/>
    </radialGradient>`,
    "da-aurora": `<linearGradient id="da-aurora" x1=".12" y1="1" x2=".88" y2="0">
      <stop stop-color="#6937ca"/><stop offset=".53" stop-color="#427cf3"/><stop offset="1" stop-color="#9cf4ec"/>
    </linearGradient>`,
  };

  // 凸面反光和接觸陰影只佔幾個像素，不對整張裝置圖套模糊濾鏡。
  const shadow = (y, rx) => `<ellipse cx="32" cy="${y}" rx="${rx}" ry="2.5" fill="url(#da-shadow)"/>`;
  const pair = left => `<g>${left}<g transform="translate(64 0) scale(-1 1)">${left}</g></g>`;
  // 在各自的螢幕內繪製同一組曲面，外框和螢幕圓角分開控制。
  function display(x, y, w, h, r, warm = false) {
    return `<clipPath id="da-display"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/></clipPath>
      <g clip-path="url(#da-display)">
        <g transform="translate(${x} ${y}) scale(${w / 100} ${h / 100})">
          <rect width="100" height="100" fill="url(#${warm ? "da-flare" : "da-ice"})"/>
          <path d="M-4 0H86C96 26 39 19-4 55Z" fill="white" opacity=".25"/>
          <path d="M-5 103V60C25 28 84 57 104 0V103Z" fill="${warm ? "#56123c" : "#101169"}"/>
          <path d="M-5 92C12 45 69 72 105 11V48C60 86 45 54 19 102H-5Z" fill="url(#${warm ? "da-flare" : "da-wave"})"/>
          <path d="M8 103C32 59 75 78 103 44V104Z" fill="url(#${warm ? "da-flare" : "da-aurora"})"/>
          <path d="M-3 83C17 47 73 70 103 14C75 75 14 51-3 92Z" fill="white" opacity=".72"/>
          <path d="M55 101C66 83 88 87 102 62V101Z" fill="#100a54" opacity=".68"/>
        </g>
      </g>`;
  }

  const ART = {
    buds: `${shadow(55, 24)}${pair(`<rect x="14.4" y="22" width="7.8" height="33" rx="3.9" fill="url(#da-silver)"/>
      <ellipse cx="18" cy="51.5" rx="2.4" ry="1.3" fill="#60697c"/>
      <path d="M12 13C21 6 31 12 30 22C29 28 23 33 15 31C5 29 4 19 12 13Z" fill="url(#da-ceramic)" stroke="#8693a5" stroke-width="1"/>
      <ellipse cx="26" cy="20" rx="2.3" ry="5" fill="#323847" transform="rotate(-18 26 20)"/>
      <path d="M12 17l4-2" stroke="#4a5262" stroke-width="2.4" stroke-linecap="round"/>`)}`,
    budscase: `${shadow(53, 25)}<g>
      <rect x="5" y="11" width="54" height="42" rx="14" fill="url(#da-ceramic)" stroke="#929dac" stroke-width=".95"/>
      <path d="M5.2 26H59" stroke="#747f92" stroke-width="1.3"/>
      <rect x="20" y="24.3" width="24" height="4" rx="2" fill="#9099a6"/>
      <path d="M10 19Q13 13 22 13H43" stroke="#fff" stroke-width="1.5" fill="none" stroke-linecap="round"/>
      <circle cx="32" cy="35" r="1.65" fill="#27b864" stroke="#dce8da" stroke-width=".65"/>
      <rect x="28" y="51" width="8" height="1.3" rx=".65" fill="#8d95a1"/></g>`,
    headphones: `${shadow(56, 27)}<g>
      <path d="M10 40V28C10 1 54 1 54 28V40" fill="none" stroke="url(#da-silver)" stroke-width="5"/>
      <path d="M12 19C19 2 45 2 52 19" stroke="#8391a2" fill="none" stroke-width="7.5" stroke-linecap="round"/>
      <path d="M12 19C19 2 45 2 52 19" stroke="url(#da-w2)" fill="none" stroke-width="5.6" stroke-linecap="round"/>
      ${[0,1].map(i => `<g transform="translate(${i*64} 0) scale(${1-i*2} 1) rotate(-10 14 43)">
        <rect x="6" y="29" width="16" height="27" rx="8" fill="url(#da-ceramic)" stroke="#94a0b1" stroke-width=".8"/>
        <rect x="17" y="29" width="8" height="27" rx="4" fill="url(#da-k)"/>
        <path d="M9 35V47" stroke="white" stroke-width="2" stroke-linecap="round"/></g>`).join("")}</g>`,
    mouse: `${shadow(58, 16)}<g>
      <rect x="16.5" y="6" width="31" height="52" rx="15.5" fill="url(#da-ceramic)" stroke="#909dad" stroke-width=".95"/>
      <path d="M32 6V26M17 27Q32 23 47 27" stroke="#a3acba" stroke-width="1" fill="none"/>
      <rect x="29.4" y="12" width="5.2" height="10.4" rx="2.6" fill="url(#da-k)"/>
      <path d="M31 14V19" stroke="#7c8595" stroke-width="1.5" stroke-linecap="round"/></g>`,
    keyboard: `${shadow(48, 30)}<g>
      <rect x="3" y="16.5" width="58" height="31" rx="4.2" fill="url(#da-metal)"/>
      <rect x="4" y="17" width="56" height="29" rx="3.4" fill="#5f6777"/>
      ${[0,1,2,3].map(row => Array.from({length:10}, (_, col) =>
        `<rect x="${5.8+col*5.32}" y="${18.5+row*5.35}" width="4.5" height="4.55" rx=".95" fill="url(#da-w2)"/>`).join("")).join("")}
      ${[[5.8,6],[12.6,5],[18.4,27],[46.2,5],[52,6]].map(([x,w]) => `<rect x="${x}" y="40" width="${w}" height="4.6" rx="1" fill="url(#da-w2)"/>`).join("")}</g>`,
    gamepad: `${shadow(51, 30)}<g>
      <path d="M19 18 h26 c8 0 12 8 14.5 19 c2.2 10 -2.5 15 -7 13 c-4 -2 -6 -9 -10.5 -9 h-20 c-4.5 0 -6.5 7 -10.5 9 c-4.5 2 -9.2 -3 -7 -13 C7 26 11 18 19 18z" fill="url(#da-w)" stroke="#8895a7" stroke-width=".95"/>
      <rect x="24" y="20" width="16" height="9" rx="2.5" fill="#6d7992" stroke="#4b566d" stroke-width=".6"/>
      <circle cx="24" cy="36" r="4.2" fill="url(#da-k)"/><circle cx="40" cy="36" r="4.2" fill="url(#da-k)"/>
      <path d="M14 27 h5 M16.5 24.5 v5" stroke="#606a7d" stroke-width="2" stroke-linecap="round"/>
      <circle cx="48" cy="25" r="1.4" fill="#606a7d"/><circle cx="51" cy="28" r="1.4" fill="#606a7d"/><circle cx="45" cy="28" r="1.4" fill="#606a7d"/><circle cx="48" cy="31" r="1.4" fill="#606a7d"/></g>`,
    phone: `${shadow(59, 17)}
      <rect x="18" y="4" width="28" height="55" rx="6.2" fill="#111827" stroke="url(#da-silver)" stroke-width="1.4"/>
      ${display(19.5, 5.5, 25, 52, 4.8)}
      <circle cx="32" cy="8.6" r="1.55" fill="#0f1420"/>`,
    tablet: `${shadow(56, 27)}
      <rect x="4" y="11" width="56" height="42" rx="5" fill="#141520" stroke="url(#da-silver)" stroke-width="1.4"/>
      ${display(7, 14, 50, 36, 2.5, true)}`,
    // Apple Watch：上下錶帶、鋁殼、數位錶冠，錶面是三個活動圓環
    watch: `${shadow(59, 13)}<g>
      <path d="M21 17 L23.5 4 H40.5 L43 17z M21 47 L23.5 59 H40.5 L43 47z" fill="url(#da-w2)"/>
      <path d="M24 6H40M24 57H40" stroke="#8c99aa" stroke-width="1.3" stroke-linecap="round"/>
      <rect x="47.4" y="23" width="3.6" height="8" rx="1.6" fill="url(#da-metal)"/><rect x="47.8" y="35" width="1.6" height="8" rx=".8" fill="#606a7d"/>
      <rect x="15.5" y="12" width="33" height="40" rx="10.5" fill="url(#da-metal)"/>
      <rect x="17" y="13.5" width="30" height="37" rx="9" fill="#08090c"/>
      <path d="M20 31V24Q20 16 28 16H36L20 31" fill="#76859e" opacity=".18"/>
      <g fill="none" stroke-width="3" stroke-linecap="round" transform="rotate(-90 32 32)">
        ${[["#fa114f", 10.6, .8], ["#92e82a", 7.3, .62], ["#1eeaef", 4, .74]].map(([c, r, f]) =>
          `<circle cx="32" cy="32" r="${r}" stroke="${c}" opacity=".25"/><circle cx="32" cy="32" r="${r}" stroke="${c}" stroke-dasharray="${(2 * Math.PI * r * f).toFixed(1)} 99"/>`).join("")}
      </g></g>`,
    speaker: `${shadow(56, 22)}<g>
      <rect x="11" y="9" width="42" height="47" rx="14" fill="url(#da-silver)"/>
      <ellipse cx="32" cy="13" rx="15.5" ry="4.5" fill="url(#da-k)"/>
      <ellipse cx="32" cy="12.8" rx="8.3" ry="2.8" fill="url(#da-aurora)"/>
      <g stroke="#65738d" stroke-width="1.6" stroke-linecap="round" stroke-dasharray=".2 3.3" opacity=".62">
        ${Array.from({length:10}, (_,i) => `<path d="M${15+i%2*1.7} ${22+i*3}h34"/>`).join("")}
      </g></g>`,
    laptop: `${shadow(52, 30)}
      <rect x="8" y="12" width="48" height="33" rx="3.8" fill="#0f1117" stroke="url(#da-silver)" stroke-width="1.25"/>
      ${display(10, 14, 44, 28, 2)}
      <path d="M28 13h8v2q0 1-1 1h-6q-1 0-1-1Z" fill="#121419"/>
      <path d="M8 45H56L62 49H2Z" fill="url(#da-silver)"/>
      <path d="M2 49H62Q61 52 57 52H7Q3 52 2 49" fill="url(#da-rim)"/>
      <path d="M25 49h14" stroke="#7e8794" stroke-width="1.5"/>`,
    pc: `${shadow(55, 21)}
      <path d="M27 40h10l2 13H25Z" fill="url(#da-metal)"/>
      <rect x="20" y="52" width="24" height="2.5" rx="1.2" fill="url(#da-silver)" stroke="#8994a3" stroke-width=".7"/>
      <rect x="5" y="9" width="54" height="35" rx="3.5" fill="#202430" stroke="url(#da-silver)" stroke-width="1.35"/>
      ${display(7, 11, 50, 31, 1.6, true)}`,
    other: `${shadow(55, 22)}<g>
      <circle cx="32" cy="32" r="23" fill="url(#da-ceramic)" stroke="#94a0b1" stroke-width=".8"/>
      <path d="M25 24 l14 14 -7 7 v-26 l7 7 -14 14" fill="none" stroke="#3478f6" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></g>`,
  };
  // 特定型號（照裝置名稱挑）：比一般圖示更像實際的樣子
  const MODEL = {
    magicmouse: `${shadow(59, 18)}<g>
      <rect x="16" y="5" width="32" height="55" rx="16" fill="url(#da-silver)"/>
      <rect x="16.7" y="5.4" width="30.6" height="52" rx="15.3" fill="url(#da-ceramic)" stroke="#909dad" stroke-width=".9"/>
      <path d="M20 23Q19 11 29 9" stroke="#fff" stroke-width="2.5" stroke-linecap="round" fill="none"/>
      <path d="M32 8V14" stroke="#bdc6d2" stroke-width=".8" stroke-linecap="round"/></g>`,
    xbox: `${shadow(51, 29)}<g>
      <path d="M17 15Q32 18 47 15C57 14 62 38 60 48Q57 56 51 49L43 41H21L13 49Q7 56 4 48C2 38 7 14 17 15Z" fill="url(#da-ceramic)" stroke="#94a0b1" stroke-width=".8"/>
      <circle cx="16" cy="25" r="4.8" fill="url(#da-k)"/><circle cx="39" cy="35.5" r="4.6" fill="url(#da-k)"/>
      <path d="M22 36H28M25 33V39" stroke="#353b4a" stroke-width="3" stroke-linecap="round"/>
      <circle cx="32" cy="20" r="2.5" fill="#444957"/>
      ${[[47,21,"#e7ad24"],[47,29,"#65af3a"],[43,25,"#409de4"],[51,25,"#dd4844"]].map(([x,y,c])=>`<circle cx="${x}" cy="${y}" r="1.9" fill="${c}" stroke="#303446" stroke-width=".6"/>`).join("")}</g>`,
    portable: `${shadow(45, 28)}<g>
      <rect x="3.5" y="19" width="57" height="26" rx="8" fill="url(#da-k)" stroke="#96a1b2" stroke-width=".8"/>
      <path d="M9 21V43M55 21V43" stroke="#9ba4b1" stroke-width=".9"/>
      ${Array.from({length:8}, (_,i)=>`<path d="M12 ${22+i*2.8}H53" stroke="#969cac" stroke-dasharray="1 2" stroke-width=".65"/>`).join("")}
      <rect x="26" y="26" width="12" height="12" rx="2" fill="#fd5b35"/>
      <path d="M32 29V33M32 35V35.2" stroke="white" stroke-width="2.2" stroke-linecap="round"/></g>`,
    // PS5 DualSense（珍珠白配色）：珍珠白帶一點粉紫／湖水綠的光澤，
    // 中間也是淺色，觸控板兩邊有藍色光條，搖桿是淺灰色
    dualsense: `${shadow(51, 31)}<g>
      <defs>
        <linearGradient id="da-pearl" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#f6f4fb"/><stop offset=".3" stop-color="#e6def3"/><stop offset=".55" stop-color="#dde9f1"/><stop offset=".8" stop-color="#cfe3e8"/><stop offset="1" stop-color="#b9c4d6"/>
        </linearGradient>
        <linearGradient id="da-pad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#efe9f8"/><stop offset="1" stop-color="#d4d0e6"/></linearGradient>
        <radialGradient id="da-stick" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#f1f2f6"/><stop offset="1" stop-color="#747b92"/></radialGradient>
      </defs>
      <path d="M18 17 h28 c8.5 0 12.5 8 15 19.5 c2.2 10.5 -2.8 15.5 -7.5 13.5 c-4 -1.8 -6 -8.5 -10.5 -8.5 h-22 c-4.5 0 -6.5 6.7 -10.5 8.5 c-4.7 2 -9.7 -3 -7.5 -13.5 C5.5 25 9.5 17 18 17z" fill="url(#da-pearl)" stroke="#83889c" stroke-width=".9"/>
      <path d="M8 36 c2 -9 5 -15 9 -17" fill="none" stroke="#fff" stroke-width="1.4" stroke-linecap="round" opacity=".8"/>
      <rect x="22" y="17.5" width="20" height="11" rx="2.5" fill="url(#da-pad)" stroke="#b9b6cc" stroke-width=".5"/>
      <path d="M21.6 19.5 c-.6 3 -.6 6 .3 9 M42.4 19.5 c.6 3 .6 6 -.3 9" fill="none" stroke="#36a3ff" stroke-width="1.3" stroke-linecap="round"/>
      <path d="M21.6 19.5 c-.6 3 -.6 6 .3 9 M42.4 19.5 c.6 3 .6 6 -.3 9" fill="none" stroke="#36a3ff" stroke-width="3" stroke-linecap="round" opacity=".25"/>
      <circle cx="25.5" cy="35.5" r="3.9" fill="url(#da-stick)" stroke="#a9adbb" stroke-width=".6"/><circle cx="38.5" cy="35.5" r="3.9" fill="url(#da-stick)" stroke="#a9adbb" stroke-width=".6"/>
      <circle cx="25.5" cy="35.5" r="2.2" fill="none" stroke="#c9ccd6" stroke-width=".6"/><circle cx="38.5" cy="35.5" r="2.2" fill="none" stroke="#c9ccd6" stroke-width=".6"/>
      <path d="M30.6 31.5 h2.8" stroke="#8d92a3" stroke-width="1" stroke-linecap="round"/>
      ${[[0, -3], [3, 0], [0, 3], [-3, 0]].map(([x, y]) => `<rect x="${13.5 + x}" y="${24.6 + y}" width="3" height="2.6" rx=".8" fill="#b2b3cb" stroke="#73778f" stroke-width=".5"/>`).join("")}
      ${[[0, -3], [3, 0], [0, 3], [-3, 0]].map(([x, y]) => `<circle cx="${49 + x}" cy="${26 + y}" r="1.45" fill="#fff" stroke="#555d76" stroke-width=".85"/>`).join("")}</g>`,
    // 羅技 MX Master 3S（淺灰色）：外形照使用者的照片描出來的輪廓；
    // 左下大拇指托是一片往外鼓的白色邊，跟機身之間有一條淡淡的凹槽；下半部稍微暗一點
    mxmaster: `${shadow(59, 18)}<g>
      <defs>
        <linearGradient id="da-mx" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#f1f2f4"/><stop offset="1" stop-color="#b7bfc9"/></linearGradient>
        <linearGradient id="da-mxt" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fafbfc"/><stop offset=".7" stop-color="#e7e9ec"/><stop offset="1" stop-color="#d3d7dc"/></linearGradient>
        <linearGradient id="da-mxw" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8d939b"/><stop offset=".5" stop-color="#f4f5f7"/><stop offset="1" stop-color="#8d939b"/></linearGradient>
      </defs>
      <path d="M29 4 C34 3.2 42 4.6 46.5 7.6 C49.5 10 50.2 14 50.2 20 L50.3 40 C50.4 48 47.5 54.5 42.5 58 C40 59.6 36 60 32.5 59.6 C27 59 21 55 17 51 C14.6 48.6 13.6 46 13.6 43 C13.6 38 14.2 33 15.6 29.6 C16.8 26.8 19.5 25 22.6 23.4 C24 22.5 24.6 21.2 24.7 19.6 L25 9.5 C25.1 6.6 26.4 4.6 29 4 Z" fill="url(#da-mx)" stroke="#8a95a4" stroke-width=".9"/>
      <clipPath id="da-mxc"><path d="M22.6 23.4 C19.5 25 16.8 26.8 15.6 29.6 C14.2 33 13.6 38 13.6 43 C13.6 46 14.6 48.6 17 51 C21 55 27 59 32.5 59.6 C29 56 25.6 51.5 23.6 46.5 C22 42.5 21.6 37 21.8 32 C21.9 28.6 22.2 25.6 22.6 23.4 Z"/></clipPath>
      <path d="M22.6 23.4 C19.5 25 16.8 26.8 15.6 29.6 C14.2 33 13.6 38 13.6 43 C13.6 46 14.6 48.6 17 51 C21 55 27 59 32.5 59.6 C29 56 25.6 51.5 23.6 46.5 C22 42.5 21.6 37 21.8 32 C21.9 28.6 22.2 25.6 22.6 23.4 Z" fill="url(#da-mxt)"/>
      <path d="M22.6 23.4 C22.2 25.6 21.9 28.6 21.8 32 C21.6 37 22 42.5 23.6 46.5 C25.6 51.5 29 56 32.5 59.6" fill="none" stroke="#c0c5cb" stroke-width=".8" stroke-linecap="round"/>
      <g clip-path="url(#da-mxc)">${[0, 1, 2, 3, 4].map((i) => `<path d="M${10 + i * 1.2} ${38 + i * 4} C${16 + i * 1.2} ${42 + i * 4} ${21 + i * 1.5} ${46 + i * 4} ${26 + i * 1.6} ${52 + i * 4}" fill="none" stroke="#bbc2ce" stroke-width=".78"/>`).join("")}</g>
      <path d="M33.4 4.4 V21.4 M40.6 4.4 V21.4" stroke="#a9b1bf" stroke-width=".82"/>
      <path d="M24.8 24.2 C28.6 23.8 31.4 23 33.4 21.4 M40.6 21.4 C43 23.3 46.4 24.4 50.2 24.4" fill="none" stroke="#a9b1bf" stroke-width=".82"/>
      <rect x="34" y="8.5" width="6" height="10" rx="1.4" fill="#5d636b"/>
      <rect x="34.7" y="9.1" width="4.6" height="8.8" rx="1" fill="url(#da-mxw)"/>
      ${Array.from({ length: 8 }, (_, i) => `<path d="M34.8 ${10 + i * 1.05} H39.2" stroke="#7b818a" stroke-width=".35"/>`).join("")}
      <rect x="35.4" y="22.4" width="3.2" height="3" rx=".8" fill="#eceef0" stroke="#b5bac1" stroke-width=".5"/>
      <text x="26.2" y="20" font-family="Inter, sans-serif" font-size="3.2" font-weight="600" fill="#606a7d" transform="rotate(-8 26.2 20)">logi</text></g>`,
    // NuPhy Air60（照使用者的影片）：淺灰鋁框、白鍵帽、灰色功能鍵、
    // 黃色空白鍵、紅橘色 Enter、湖水綠 Esc
    nuphy: `${shadow(47, 30)}<g>
      <defs><linearGradient id="da-alu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6e9ec"/><stop offset="1" stop-color="#b9bfc5"/></linearGradient></defs>
      <rect x="3" y="18.5" width="58" height="28" rx="3" fill="url(#da-alu)" stroke="#8e98a4" stroke-width=".65"/><rect x="4.3" y="19.6" width="55.4" height="25.7" fill="#515d6c" rx="1.6"/>
      ${(() => {
        const W = "#f7f7f5", G = "#a3abb1", out = [];
        const key = (x, y, w, c) => out.push(`<rect x="${x.toFixed(2)}" y="${y}" width="${w.toFixed(2)}" height="4" rx=".8" fill="${c}" stroke="rgba(0,0,0,.16)" stroke-width=".35"/><rect x="${(x + .5).toFixed(2)}" y="${y + .4}" width="${(w - 1).toFixed(2)}" height="2.6" rx=".6" fill="#fff" opacity="${c === W ? .55 : .18}"/>`);
        const u = 3.6, x0 = 5, step = 0.62;
        // 每一列：[寬度(單位), 顏色]
        const rows = [
          [[1, "#5cc8b9"], ...Array(12).fill([1, W]), [2, G]],
          [[1.5, G], ...Array(12).fill([1, W]), [1.5, W]],
          [[1.75, G], ...Array(11).fill([1, W]), [2.25, "#ea5a3d"]],
          [[2.25, G], ...Array(10).fill([1, W]), [1.75, G], [1, G]],
          [[1.25, G], [1.25, G], [1.25, G], [6.25, "#f4c04b"], [1, G], [1, G], [1, G], [1, G], [1, G]],
        ];
        rows.forEach((r, ri) => {
          let x = x0;
          const total = r.reduce((t, [w]) => t + w, 0), scale = 15 / total;
          for (const [w, c] of r) { const ww = w * u * scale; key(x, 20.5 + ri * 5, ww - step, c); x += ww; }
        });
        return out.join("");
      })()}</g>`,
    ipad: `${shadow(59.5, 23)}
      <rect x="12" y="4.5" width="40" height="55" rx="5.2" fill="#0b0c11" stroke="url(#da-rim)" stroke-width="1.35"/>
      ${display(14.5, 7, 35, 50, 2.9)}
      <circle cx="50.8" cy="32" r=".62" fill="#495465"/>
      <rect x="25.5" y="54.4" width="13" height="1" rx=".5" fill="#fff" opacity=".9"/>`,
    iphone: `${shadow(60, 16)}
      <path d="M17.6 15v3m0 4v6m0 3v6M46.4 22v10" stroke="#7c8491" stroke-width="1.65" stroke-linecap="round"/>
      <rect x="18" y="3.5" width="28" height="56.5" rx="7.2" fill="#0e0b11" stroke="url(#da-silver)" stroke-width="1.35"/>
      ${display(19.6, 5.1, 24.8, 53.3, 5.75, true)}
      <rect x="26.7" y="7" width="10.6" height="3.1" rx="1.55" fill="#090813"/>
      <rect x="26.5" y="55.6" width="11" height="1" rx=".5" fill="white"/>`,
    airpodsmax: `${shadow(57, 27)}
      <path d="M8.5 35V27C8.5-2 55.5-2 55.5 27V35" stroke="url(#da-metal)" stroke-width="3.5" fill="none"/>
      <path d="M12 18C17 1 47 1 52 18L49 20C43 9 21 9 15 20Z" fill="url(#da-w2)" stroke="#929daf" stroke-width=".9"/>
      <rect x="45" y="22" width="5.5" height="4" rx="1.4" fill="url(#da-rim)"/>
      ${pair(`<g transform="rotate(-12 15 41)">
        <rect x="9" y="25" width="18" height="32" rx="8" fill="url(#da-rim)"/>
        <rect x="5" y="25" width="18" height="32" rx="8.5" fill="url(#da-silver)" stroke="#8894a4" stroke-width=".85"/>
        <rect x="6.6" y="26" width="13" height="29" rx="6.5" fill="url(#da-ceramic)" stroke="#94a0b1" stroke-width=".8"/>
        <path d="M10 31q-2 4-1 11" stroke="white" stroke-width="2" stroke-linecap="round" fill="none"/>
        <rect x="11" y="51" width="4" height="1.1" rx=".55" fill="#59677b"/></g>`)}`,
    // Pro 的通知顯示開蓋耳機盒；只回報充電盒時使用閉蓋圖。
    airpods: `${shadow(55.5, 26)}
      <rect x="5" y="9" width="54" height="26" rx="13" fill="url(#da-w2)" stroke="#929daf" stroke-width=".9"/>
      <rect x="8" y="12" width="48" height="19" rx="9.5" fill="url(#da-metal)"/>
      <path d="M10 23Q11 13 22 13H42Q53 13 54 23" fill="none" stroke="#fff" stroke-width="1.1" opacity=".7"/>
      ${pair(`<path d="M10 33C9 26 14 17 20 18Q28 19 26 34" fill="url(#da-ceramic)" stroke="#a1a8b4" stroke-width=".7"/>
        <path d="M24 22Q27 20 30 22Q32 26 29 31H24Z" fill="url(#da-w2)" stroke="#9199aa" stroke-width=".75"/>
        <ellipse cx="19" cy="21.6" rx="3" ry="1.45" transform="rotate(29 19 21.6)" fill="#141922"/>`)}
      <path d="M5.5 29.5H58.5V39Q58.5 55 42 55H22Q5.5 55 5.5 39Z" fill="url(#da-ceramic)" stroke="#929eae" stroke-width=".85"/>
      <path d="M9 32V39Q9 49 18 51" stroke="#fff" stroke-width="2.6" stroke-linecap="round" fill="none"/>
      <path d="M22 30Q23 32 25 32H39Q41 32 42 30" fill="#c2c8d2"/>
      <circle cx="32" cy="38" r="1.45" fill="#39bd6c"/>`,
    homepod: `${shadow(54, 23)}
      <defs><pattern id="da-mesh" width="3" height="3" patternUnits="userSpaceOnUse">
        <circle cx=".8" cy=".8" r=".62" fill="#677384"/><circle cx="2.3" cy="2.3" r=".62" fill="#677384"/>
      </pattern></defs>
      <defs><path id="da-shell" d="M17 12Q32 7 47 12C62 21 59 46 44 53Q32 57 20 53C5 46 2 21 17 12"/></defs>
      <use href="#da-shell" fill="url(#da-ceramic)" stroke="#929daf"/>
      <use href="#da-shell" fill="url(#da-mesh)" opacity=".65"/>
      <ellipse cx="32" cy="14" rx="16" ry="5.6" fill="#252a43"/>
      <ellipse cx="32" cy="14" rx="11" ry="3.9" fill="url(#da-aurora)"/>
      <path d="M19 14h4m18 0h4m-2-2v4" stroke="white" stroke-width="1.1"/>`,
    magicboard: `${shadow(46, 30)}
      <rect x="2.5" y="18" width="59" height="28" rx="3.7" fill="url(#da-w2)" stroke="#8c95a4"/>
      <rect x="4.2" y="19.5" width="55.6" height="24.5" rx="2.2" fill="#9ba2ad"/>
      <path d="M6 22H58M6 26.8H58M6 31.6H58M6 36.4H58" stroke="#fff" stroke-width="3.75" stroke-dasharray="3.45 1"/>
      <path d="M6 41.2H11M12 41.2H18M19 41.2H44M45 41.2H51M52 41.2H58" stroke="#f9fafc" stroke-width="3.7"/>`,
  };
  // 先分種類再選型號，避免充電盒、耳罩或名稱含 iPhone 的周邊誤用手機與耳塞圖。
  const MODEL_MATCH = {
    gamepad: [[/dualsense|ps5.*controller/i, "dualsense"], [/xbox/i, "xbox"]],
    mouse: [[/mx[ -]?master/i, "mxmaster"], [/magic[ -]?mouse/i, "magicmouse"]],
    speaker: [[/homepod/i, "homepod"], [/jbl.*(?:flip|charge|xtreme)/i, "portable"]],
    keyboard: [[/magic[ -]?keyboard/i, "magicboard"], [/nuphy|air\s?(60|75|96)|halo\s?(65|75|96)/i, "nuphy"]],
    tablet: [[/ipad/i, "ipad"]],
    phone: [[/iphone/i, "iphone"]],
    headphones: [[/airpods[ -]?max/i, "airpodsmax"]],
    buds: [[/airpods.*pro/i, "airpods"]],
  };
  ART.headset = ART.headphones;
  // 只掛入該型號會用到的漸層；快取鍵取自固定圖庫，不儲存裝置名稱。
  const cache = new Map();
  function artwork(name, type) {
    const model = Object.hasOwn(MODEL_MATCH, type) && MODEL_MATCH[type].find(([pattern]) => pattern.test(name))?.[1];
    const drawing = model ? MODEL[model] : Object.hasOwn(ART, type) ? ART[type] : ART.other;
    const key = model || (Object.hasOwn(ART, type) ? type : "other");
    if (!cache.has(key)) {
      const defs = Object.entries(gradients).filter(([id]) => drawing.includes(`url(#${id})`)).map(([, svg]) => svg).join("");
      cache.set(key, `<svg class="art" viewBox="0 0 64 64" aria-hidden="true"><defs>${defs}</defs>${drawing}</svg>`);
    }
    return cache.get(key);
  }
  window.deviceArtFor = artwork;
  window.deviceArt = type => artwork("", type);
})();
