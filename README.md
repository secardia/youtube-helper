# YouTube helper

A userscript for youtube.com. It:

- hides Shorts everywhere;
- hides the « Most relevant » shelf of Subscriptions, leaving only the newest-first feed;
- adds a speed control « ‹‹ 1.25x ›› » (x0.1 to x16), remembered per channel;
- adds shortcuts on a video: `,` / `;` previous / next frame, `h` / `m` slower / faster (`m` no longer mutes);
- likes a video automatically after 30 s of playback;
- removes a video from Watch Later at 90% watched, and adds a trash button on the Watch Later page;
- adds a button that copies a yt-dlp command (MP4 up to 1080p, English subtitles when the video was shot in English, never gives up).

## Install

With ScriptCat (Brave), open the script's raw URL; ScriptCat offers to install it and updates it from `@updateURL` / `@downloadURL` afterwards:

https://raw.githubusercontent.com/secardia/youtube-helper/main/youtube-helper.user.js

Tampermonkey works the same way as a fallback.

## Tests

```
node --test
```

## License

YouTube helper is licensed under the MIT License. See the [LICENSE](LICENSE) file for more information.
