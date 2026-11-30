# Watchroom Beta

Watchroom lives in Molomon's `room/` folder and is published with the rest of the site at https://solomonmm876.github.io/molomon/room/. Molomon → Watch → Watchroom opens the shared room through the signed-in launcher (`watchroom.html`); see [WATCHROOM_SETUP.md](WATCHROOM_SETUP.md).

Direct shared links, screen and tab audio sharing, camera and microphone calls, and reactions for two people in desktop Brave or Chrome.

Open a link lets either person send a movie, episode or webpage address. Each device loads that page directly inside Watchroom. Cross-origin browsing stays local, so paste a new movie or episode link to change it for both. The countdown cues manual playback. Open in new tab is always available if a site blocks embedding or its player does not work inside the room. YouTube and Vimeo links use their official embed players; direct MP4/WebM/OGV files use a native player. Links stay in room memory and are shared with a joining or reconnecting partner.

## Watching in sync

Open a link gives each person their own copy of the site's player, so the two copies are only as close as the countdown makes them. Browsers don't let one site press play, pause or seek on another site's player, so Watchroom cannot keep two copies of a site like RamoFlix in step.

For the exact same moment on both screens, use **Watch in sync** (on the shared-link bar) or **Share a tab**: one person opens the movie in its own tab and streams that tab with its audio. The partner sees and hears that stream, and the person streaming plays, pauses and skips in the movie's tab. The partner can press **Ask to pause**, which pops up and chimes on the streamer's side. While streaming, the shared tab goes quiet and its sound plays inside Watchroom instead (Chrome's `suppressLocalAudioPlayback`), so the sound mix works for both people. Picture quality depends on the streamer's upload speed: up to 1080p at 30 fps and 4 Mbps.

## Sound mix

One **Movie ⟷ Voice** slider below the screen sets the balance. The middle is even. Sliding toward Voice lowers the movie to 15% and raises your partner's voice up to 300%; sliding toward Movie lowers the voice. **Auto-balance** (on by default) lowers the movie to about a third while your partner is talking and brings it back after a pause. Both settings are saved on that device.

The mix controls the movie for streamed tabs (yours and your partner's), direct video files, and YouTube and Vimeo links. Other sites opened with Open a link set their own volume inside their player; there the slider still sets your partner's voice, and the bar says "Voice only".

Voice above 100% and Auto-balance use Web Audio, which the browser starts after your first click in the room. A boosted voice skips the browser's normal playback path, so use headphones to keep the movie and your partner's voice from echoing back.

## Rooms

Make a room and send its private invitation link to your partner. Keep the host tab open. Choose a browser tab and enable tab audio when sharing.

Molomon can open one reusable shared room automatically after Google sign-in. Its private Firebase access document supplies the room ID and key at runtime. The shared invitation uses shared=1 in its fragment: the first arrival hosts, the second joins, and setup is skipped. Camera and microphone begin off. After a host leaves or refreshes, the remaining person tries to reopen the same room. Keep the private room key out of this public repository.

The webpage fills the workspace. Two compact camera tiles float above the lower-right toolbars; text chat has been removed. Fullscreen with cameras expands the whole Watchroom, keeping both webcams and room controls visible. Press Escape or Exit fullscreen to return. Focus view also keeps the cameras visible. Drag panel headers and resize from a corner in normal desktop view. Layouts are saved in your browser; Reset layout restores the default. Reactions and their sound setting are available from the compact Reactions menu.

## Updates

Edit the files in `room/` and push Molomon to `main`; the Publish Molomon workflow runs the room tests (`node --test test/room/*.mjs`) and publishes `room/` as-is. There is no build step: `room/index.html` already carries the `watchroom-transport` = `peerjs` meta tag that selects the direct PeerJS connection. Bump the `?v=` stamps in `room/index.html` when you change its CSS or scripts. Once deployment finishes, refresh the website. Refreshing the host tab ends the current room, so update between watch sessions.

To preview locally, serve the Molomon folder (see the README) and open `/room/`. `app.js` still contains dormant code paths from the retired Cloudflare and browser-extension versions; only the PeerJS path is used.

## Connection

GitHub Pages hosts the website files. Public PeerJS Cloud provides connection signaling; media and room controls travel over WebRTC. Both people need internet access. Connected means both media transport and the message channel are ready. Reconnect remains available if controls or media stop responding, and capture permissions are preserved during reconnection. A TURN relay may be required on some networks; none is included. Camera, mic and sharing require browser permission and HTTPS or localhost. Protected video can prevent capture.

PeerJS 1.5.5 is bundled under its MIT license in `room/vendor/PEERJS-LICENSE.txt`.
