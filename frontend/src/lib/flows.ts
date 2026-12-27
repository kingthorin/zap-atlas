/**
 * Named flows for the Code explorer: a start and an end type, traced at play time as the shortest paths between them with the
 * chosen layers (so they follow the data, not a hand-drawn list). Each was checked against the code graph with the default layers.
 */
export interface Flow { id: string; group: string; title: string; text: string; from: string; to: string }

export const FLOWS: Flow[] = [
  { id: "ascan-request", group: "Scanning", title: "A parameter rule sends a request",
    text: "Rules that attack one parameter at a time extend AbstractAppParamPlugin, which runs the rule once for each parameter of each variant (query, form, JSON, cookie, header, and so on). SQL injection's error-based test sets the parameter on a new message and calls sendAndReceive. Every rule type sends this way: AbstractPlugin.sendAndReceive adds the scan id header, drops If-Modified-Since and If-None-Match, fixes Content-Length, delays the request, runs the scanner hooks, regenerates anti-CSRF tokens, and tells the HostProcess, then sendMessageImpl hands the message to the HttpSender.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.ascanrules.SqlInjectionScanRule#testErrorBasedSqlInjection(String,String)", to: "symbol:zaproxy:org.parosproxy.paros.network.HttpSender#sendAndReceive(HttpMessage,HttpRequestConfig)" },
  { id: "ascan-request-message", group: "Scanning", title: "A message rule sends a request",
    text: "Rules that look at the whole message extend AbstractAppPlugin and implement scan(), once per scanned message. Directory browsing takes a new copy of the message with getNewMsg and sends it. Every rule type sends this way: AbstractPlugin.sendAndReceive adds the scan id header, drops If-Modified-Since and If-None-Match, fixes Content-Length, delays the request, runs the scanner hooks, regenerates anti-CSRF tokens, and tells the HostProcess, then sendMessageImpl hands the message to the HttpSender.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.ascanrules.DirectoryBrowsingScanRule#scan()", to: "symbol:zaproxy:org.parosproxy.paros.network.HttpSender#sendAndReceive(HttpMessage,HttpRequestConfig)" },
  { id: "ascan-request-host", group: "Scanning", title: "A host rule sends a request",
    text: "Rules that test a whole host extend AbstractHostPlugin and implement scan(), once per host. The cloud metadata rule sends one request for each cloud provider endpoint. Every rule type sends this way: AbstractPlugin.sendAndReceive adds the scan id header, drops If-Modified-Since and If-None-Match, fixes Content-Length, delays the request, runs the scanner hooks, regenerates anti-CSRF tokens, and tells the HostProcess, then sendMessageImpl hands the message to the HttpSender.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.ascanrules.CloudMetadataScanRule#scan()", to: "symbol:zaproxy:org.parosproxy.paros.network.HttpSender#sendAndReceive(HttpMessage,HttpRequestConfig)" },
  { id: "af-ascan", group: "Scanning", title: "The Automation Framework starts an active scan",
    text: "The activeScan job asks the active scan extension for a scan, which runs a HostProcess for each host.",
    from: "symbol:zap-extensions:org.zaproxy.addon.automation.jobs.ActiveScanJob", to: "symbol:zaproxy:org.parosproxy.paros.core.scanner.HostProcess" },
  { id: "proxy-listeners", group: "Proxy and crawling", title: "The proxy hands each message to its listeners",
    text: "ProxyThread handles one browser connection and calls every ProxyListener before and after the server answers.",
    from: "symbol:zaproxy:org.parosproxy.paros.core.proxy.ProxyThread", to: "symbol:zaproxy:org.parosproxy.paros.core.proxy.ProxyListener" },
  { id: "spider-request", group: "Proxy and crawling", title: "The spider sends its requests",
    text: "The spider add-on fetches each page it finds through core's HttpSender.",
    from: "symbol:zap-extensions:org.zaproxy.addon.spider.Spider", to: "symbol:zaproxy:org.parosproxy.paros.network.HttpSender" },
  { id: "reports-alerts", group: "Reporting", title: "Reports read the alerts",
    text: "The reports add-on reads core's Alert records to fill its templates.",
    from: "symbol:zap-extensions:org.zaproxy.addon.reports.ExtensionReports", to: "symbol:zaproxy:org.parosproxy.paros.core.scanner.Alert" },
  { id: "passive-scan", group: "Scanning", title: "Passive scanning runs the scan rules",
    text: "The passive scan extension keeps its rules in a PassiveScannersManager, and each rule extends core's PluginPassiveScanner.",
    from: "symbol:zap-extensions:org.zaproxy.addon.pscan.ExtensionPassiveScan2", to: "symbol:zaproxy:org.zaproxy.zap.extension.pscan.PluginPassiveScanner" },
  { id: "ws-handshake", group: "WebSockets", title: "A WebSocket handshake becomes a channel",
    text: "When a response upgrades to WebSockets, the extension takes over the socket and creates a WebSocketProxy for that channel; two threads then read each direction.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.ExtensionWebSocket", to: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.WebSocketProxy" },
  { id: "ws-observers", group: "WebSockets", title: "Every frame goes to the channel's observers",
    text: "The WebSocketProxy passes each message, in either direction, to its WebSocketObserver list: storage, breakpoints, scanners, and the display.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.WebSocketProxy", to: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.WebSocketObserver" },
  { id: "ws-storage", group: "WebSockets", title: "Channels and messages are stored",
    text: "The storage observer saves each channel and message through TableWebSocket, so they survive in the session.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.db.WebSocketStorage", to: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.db.TableWebSocket" },
  { id: "ws-tab", group: "WebSockets", title: "The WebSockets tab shows the messages",
    text: "The extension builds the WebSocketPanel, which shows the stored messages through its table model.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.ExtensionWebSocket", to: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.ui.WebSocketMessagesViewModel" },
  { id: "ws-send", group: "WebSockets", title: "A message ZAP sends goes through the channel",
    text: "Frames ZAP sends itself (manual, from scripts, or from the fuzzer) go through the channel's WebSocketProxy, which notifies the observers as for any other frame.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.fuzz.WebSocketFuzzer", to: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.WebSocketProxy" },
  { id: "ws-api", group: "WebSockets", title: "The API reads the stored channels",
    text: "The API classes ask the extension for its storage to list channels and messages.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.WebSocketAPI", to: "symbol:zap-extensions:org.zaproxy.zap.extension.websocket.db.WebSocketStorage" },
  { id: "addon-startup", group: "Add-on lifecycle", title: "At start-up, extensions come from the add-ons",
    text: "Control asks ExtensionFactory for the extensions in core and in every installed add-on, then ExtensionLoader starts them.",
    from: "symbol:zaproxy:org.parosproxy.paros.control.Control", to: "symbol:zaproxy:org.parosproxy.paros.extension.Extension" },
  { id: "addon-requirements", group: "Add-on lifecycle", title: "An add-on must meet its run requirements",
    text: "Before an add-on runs, the loader checks its requirements: the ZAP and Java versions and the add-ons it depends on.",
    from: "symbol:zaproxy:org.zaproxy.zap.control.AddOnLoader", to: "symbol:zaproxy:org.zaproxy.zap.control.AddOn.AddOnRunRequirements" },
  { id: "addon-classes", group: "Add-on lifecycle", title: "Each add-on gets its own class loader",
    text: "The loader gives every add-on an AddOnClassLoader, which lists the add-on's classes (AddOnClassnames) so extensions and scan rules are found without loading everything.",
    from: "symbol:zaproxy:org.zaproxy.zap.control.AddOnLoader", to: "symbol:zaproxy:org.zaproxy.zap.control.AddOnClassnames" },
  { id: "addon-update", group: "Add-on lifecycle", title: "An update replaces the installed add-on",
    text: "The auto-update extension checks the AddOnCollection for newer files and downloads them; the AddOnLoader then uninstalls the old version and installs the new one through AddOnInstaller.",
    from: "symbol:zaproxy:org.zaproxy.zap.extension.autoupdate.ExtensionAutoUpdate", to: "symbol:zaproxy:org.zaproxy.zap.control.AddOnInstaller" },
  { id: "addon-remove", group: "Add-on lifecycle", title: "Removing an add-on",
    text: "The loader uninstalls the add-on's extensions and files; whatever cannot be deleted while ZAP runs is queued in PostponedTasksRunner for the next start.",
    from: "symbol:zaproxy:org.zaproxy.zap.extension.autoupdate.ExtensionAutoUpdate", to: "symbol:zaproxy:org.zaproxy.zap.control.PostponedTasksRunner" },
  { id: "addon-shutdown", group: "Add-on lifecycle", title: "At shutdown, extensions are stopped",
    text: "On exit Control asks ExtensionLoader to stop every extension, including those that came from add-ons.",
    from: "symbol:zaproxy:org.parosproxy.paros.control.Control", to: "symbol:zaproxy:org.parosproxy.paros.extension.ExtensionLoader" },
];

/** The flows by group, in the order the groups first appear, for a menu with headings. */
export const FLOW_GROUPS: { group: string; flows: Flow[] }[] = FLOWS.reduce<{ group: string; flows: Flow[] }[]>((acc, f) => {
  const g = acc.find(x => x.group === f.group);
  if (g) g.flows.push(f); else acc.push({ group: f.group, flows: [f] });
  return acc;
}, []);
