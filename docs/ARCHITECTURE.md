# Architecture

Æ Strøm has one Tauri window. Rust owns playback, metadata, audio processing
and the saved configuration. Tæt owns the live controls and unsaved input.

```text
Tæt controls → web/radio.js → web/bridge.js → src/main.rs
                                                   ↓
                                    radio-controller (controller.rs)
                                      ├─ radio-config-writer
                                      └─ radio-session-owner (session.rs)
                                           ├─ AudioEngine → PCM ring → CPAL
                                           └─ SessionMetadata → optional fallback
```

## Commands, state and ordering

1. The host queues an `Action` on a bounded 256-message channel. It waits
   for the reply in `spawn_blocking`, outside the native UI loop.
2. The controller captures one `Snapshot` per revision and keeps a copy for
   `get_snapshot`. A successful action delivers the snapshot over the invoke
   reply. The native bridge also notifies local subscribers with that object.
   Background changes, rejected actions and shutdown use `radio-state`.
   If the command receiver has gone away, the controller emits the committed
   state as an event. Rejected commands also return their error to the caller.
3. The UI subscribes before requesting its initial snapshot. It renders only
   increasing revisions. An older successful reply can still acknowledge a
   specific URL save. An older rejected action cannot replace newer feedback.
4. While playback is requested the controller targets a 50 ms interval for
   `spectrum` events. Only five amplitudes and their session information cross
   IPC. PCM stays in Rust.

Keep `web/contracts.d.ts` in sync with `Action`, `Snapshot`, `Spectrum` and the
bridge. `web/radio.d.ts` describes the separate UI lifecycle and panel API.

| Identifier | Scope and purpose |
| --- | --- |
| `Snapshot.revision` | Orders state across events, startup and delayed command replies. |
| `generation` | Invalidates metadata and spectrum from a previous playback selection. The controller checks station and cancellation too. |
| Session `revision` | Tracks which play/stop request the owner has installed. Replacements can arrive while an old worker is joining. |
| Audio `request_id` | Identifies a particular HTTP response, including reconnects within a session. |
| Fallback `epoch` | Invalidates metadata callbacks after replacing or stopping a secondary source. |

## Playback and thread ownership

`requestedPlaying` represents intent. A live player with Play enabled can
report `stopped` and “No stream URL” on an empty slot. Selection of a configured
slot resumes it. Stop clears intent. A new process always starts stopped.

Only the session owner joins the retiring audio and metadata workers. It
samples engine status once per poll and keeps a terminal error visible after
retiring that worker. The controller disarms playback on a terminal error.
A successful reconnect clears the previous cause. Stop takes precedence.

| Source | Responsibility |
| --- | --- |
| `src/net.rs` | Cancellable HTTP requests and bounded delivery to synchronous readers. |
| `src/audio/engine.rs` | Probe, decoder resets, reconnects, device setup, EQ and PCM delivery. |
| `src/audio/engine/pcm.rs` | Buffer decoded frames, match the device rate, map channels and produce interleaved samples and a pre-EQ mono signal. |
| `src/audio/dsp.rs` | EQ smoothing and windowed FFT on the decoder thread. Only the five resulting levels enter shared state. |
| `src/audio/engine/output.rs` | Drain the ring, fill gaps with silence and apply gain. The CPAL data callback uses atomics and never waits on the engine mutex. |
| `src/session/metadata.rs` | Select the metadata source and retire old providers. |

PCM uses the decoded rate and channel count. Format changes discard partial
input and rebuild the resampler when needed. A frame contains one sample per
channel. The half-second ring is measured in interleaved samples. Backpressure
checks for Stop and device failure. The headless tests drain the same ring
without opening a sound device.

Output counters are independent atomic observations. Lifetime totals span
reconnects. Optional timing resets on each new response and distinguishes
real silence, mute and underruns. A live snapshot can straddle a callback.

## Metadata routing

Playback requests `Icy-MetaData: 1` on its audio GET. A valid positive
`icy-metaint` selects metadata from that same response: a streaming reader removes
ICY framing before Symphonia and sends normalized titles with the audio request
ID. No parallel metadata connection is opened, even when a cached ICY/JSON hint
exists or the station temporarily sends only empty metadata blocks. Framing and
title deduplication reset with each audio reconnect.

Without ICY, playback first consumes Symphonia's probe/container metadata logs.
ARTIST plus TITLE, or a complete TITLE, supplies the current track. All new
revisions are consumed, including metadata accompanying Ogg logical-stream
changes; artwork-only revisions do not hide title revisions. Only when both ICY
and a usable container title are absent is the metadata provider enabled. A later
container title retires an already-running fallback; a new Ogg link without a
title can enable it again. Configured
`metadataType`/`metadataUrl` are then fallback hints, including FLAC plus an AAC
sibling. Existing sibling discovery and JSON fallback remain available; the
provider does not re-probe the audio URL already checked by playback. In-band
success does not overwrite a configured fallback URL. The session owner retires
the previous fallback on a capability change and rejects callbacks from old
requests/sources/generations. Titles follow decoder read-ahead, so a small lead
relative to audible PCM remains possible. This routing does not establish or
enforce the station's absolute live edge.

Station names are independent of track titles. The audio response's icy-name
continues to supply the station name regardless of icy-metaint. Explicit
container station fields (STATION, STATION_NAME, STATIONNAME, RADIO_NAME,
RADIOSTATIONNAME, ICY-NAME and ID3 TRSN aliases) and secondary-source names fill
only an empty config name; the controller checks emptiness at event application
time. ARTIST, TITLE, ALBUM, ORGANIZATION and PUBLISHER are not guessed as station
names.

## Settings, EQ and keyboard

`web/radio.js` owns startup, disposal, panel state and snapshot selection.
`player-strip.js` owns transport controls, ticker and spectrum. The settings
and equalizer panels are created once and hidden between visits. All controls
use the same pinned Tæt runtime and public control API. ChannelIndicator and
SpectrumAnalyzer are app-owned BaseControl extensions.

`settings-panel.js` keeps the browsed bank separate from the playback bank.
Opening Settings explicitly selects the playback bank. Restoring from compact
mode keeps the editor page. Clicking a bank browses without tuning.
`keyboard.js` routes digits to the visible Settings page or otherwise to the
playback bank. Letter keys change both. Editors, composition, repeats and
modified shortcuts retain their guards.

Settings station TextInputs present the saved station name while unfocused and
the URL while focused; an unknown name falls back to the URL. Presentation swaps
use silent public control mutations and never count as edits. URL drafts and
in-flight commits are keyed by browsed bank/slot, independent of the displayed
text. Enter/blur commits only a real draft, coalesces an identical pending save,
and preserves rejected/newer edits. Successful replies acknowledge saves even
when their older snapshots are correctly rejected by the revision guard. State
updates do not replace a focused editor's value or selection.

`equalizer-panel.js` owns the preset editor, eleven gain controls, grid
measurement and drag tracking. Silent writes keep backend updates from
dispatching new actions.

## Native window and startup

The UI waits for both subscriptions, the initial state, bundled fonts and
successful layout before signaling `ui_ready`. Failure tears down the owner and
subscriptions. The Windows host disables default WebView2 context menus before
reveal. Keyboard clipboard operations and accessible labels stay available.
Control labels and ticker updates remove native hover titles.

`window-layout.js` serializes requests. `showPanel` and `setCompact` return the
layout completion promise. The host prepares placement before committing bounds,
so upward expansion can anchor the strip to the viewport bottom. This anchor
stays in place through collapse. Browser preview uses document flow.

The host chooses the strip monitor and its work area, accounts for frame insets
and DPI, and applies Windows position and size together with `SetWindowPos`.
Horizontal expansion preserves the right edge, then tries the left edge, then
clamps to the work area. An oversized window aligns left. Panels prefer below,
then above, then the roomier side. Dragging keeps the current direction until
a layout change. Saved coordinates describe the strip, including for an upward
panel.

## Configuration and persistence

`src/launch.rs` selects startup mode. `src/profile.rs` prepares and locks the
profile. Normal use stores config beside the EXE. A Cargo release build in
the project uses the project-root config. WebView data, locks and migration
receipts live in app-local data. Explicit `--data-dir` disables previous-profile
discovery. Fake playback defaults to a separate preview directory.

`src/controller/config_writer.rs` holds one in-flight write and one replaceable
pending config. It waits for 300 ms of quiet, capped at one second of continuous
edits. Title changes alone never trigger saves. Shutdown flushes the latest
config and leaves the controller available for retry on failure. Abrupt
termination can lose pending changes. See [storage](CONFIG_STORAGE.md) and
[compatibility](CONFIG_COMPATIBILITY.md) for atomic saves, validation, migration,
backup and conflict handling.

## Error reporting

Reconnects keep the last concrete HTTP, decoder or device error. Transport
errors omit the request URL. Successful playback clears the previous cause.

HTTPS retains the transport's default certificate verification. There are no
per-station bypasses or automatic HTTPS-to-HTTP downgrades. Windows certificate
validity code CERT_E_EXPIRED (0x800B0101 / -2146762495) becomes the terminal
English message "Server certificate has expired or is not yet valid" instead
of repeated reconnect attempts. Schannel/native-tls hides the raw io::Error,
so recognition uses the numeric code retained in the error chain, independent
of the OS message language. Original details remain in diagnostic logging.
Other transport errors retain the existing classification and verification.
