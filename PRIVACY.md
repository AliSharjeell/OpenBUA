# OpenBUA privacy

Updated December 2026

OpenBUA runs in Chrome. The services you connect can receive data from the browser. Choose a trusted model and review any demonstration before using it.

- **On your device** Chrome extension storage holds settings, provider credentials, profile details, chat history and saved examples. Large uploads may use IndexedDB. Saved examples can contain page labels, site origins, copied text you opted into and screenshots you deliberately saved. Use Delete in the recorder to remove a saved example. Deleting it does not remove copies already added to chat.
- **While recording** the extension watches supported top-level pages in the chosen window. It stores action timing, labels and visible context. It tries to exclude sensitive fields. Filtering cannot catch all private information. Stop before entering secrets or switching to private content. Discard cancels an unfinished recording.
- **Model access** tasks can send instructions, page content, tool results, attachments and screenshots to the provider you configure. The optional subscription helper forwards text and tool definitions through a signed-in vendor CLI. Providers and local CLI histories have their own retention policies.
- **Browser connections** an authorized MCP client or paired bot may inspect web pages and operate signed-in accounts. A paired bot can preview its window, read the recorded example and access the information shown there. The BUA Bots server can return saved frames to the review panel. Actions and results can appear in local traces, the activity tab and the bot chat. Chrome manages the login session. Pairing does not export saved passwords or cookies. Other windows in the same profile share account state.
- **WhatsApp** connecting a key allows paired text requests to start browser tasks. The platform receives the replies. OpenBUA keeps the agent key in memory while connected. Disconnect or close the panel to stop polling. A task already submitted may continue elsewhere.
- **Permissions** tab access, scripting, page access and screenshots support inspection, form filling, recordings and previews. Keep pairing codes private and revoke connections when finished.

See the [setup guide](README.md) for connection and recording controls.
