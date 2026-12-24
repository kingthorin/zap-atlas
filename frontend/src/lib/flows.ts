/**
 * Named flows for the Code explorer: a start and an end type, traced at play time as the shortest paths between them with the
 * chosen layers (so they follow the data, not a hand-drawn list). Each was checked against the code graph with the default layers.
 */
export interface Flow { id: string; title: string; text: string; from: string; to: string }

export const FLOWS: Flow[] = [
  { id: "ascan-request", title: "An active scan rule sends a request",
    text: "A scan rule extends AbstractPlugin, which holds the HttpSender that sends each attack request.",
    from: "symbol:zap-extensions:org.zaproxy.zap.extension.ascanrules.SqlInjectionScanRule", to: "symbol:zaproxy:org.parosproxy.paros.network.HttpSender" },
  { id: "af-ascan", title: "The Automation Framework starts an active scan",
    text: "The activeScan job asks the active scan extension for a scan, which runs a HostProcess for each host.",
    from: "symbol:zap-extensions:org.zaproxy.addon.automation.jobs.ActiveScanJob", to: "symbol:zaproxy:org.parosproxy.paros.core.scanner.HostProcess" },
  { id: "proxy-listeners", title: "The proxy hands each message to its listeners",
    text: "ProxyThread handles one browser connection and calls every ProxyListener before and after the server answers.",
    from: "symbol:zaproxy:org.parosproxy.paros.core.proxy.ProxyThread", to: "symbol:zaproxy:org.parosproxy.paros.core.proxy.ProxyListener" },
  { id: "spider-request", title: "The spider sends its requests",
    text: "The spider add-on fetches each page it finds through core's HttpSender.",
    from: "symbol:zap-extensions:org.zaproxy.addon.spider.Spider", to: "symbol:zaproxy:org.parosproxy.paros.network.HttpSender" },
  { id: "reports-alerts", title: "Reports read the alerts",
    text: "The reports add-on reads core's Alert records to fill its templates.",
    from: "symbol:zap-extensions:org.zaproxy.addon.reports.ExtensionReports", to: "symbol:zaproxy:org.parosproxy.paros.core.scanner.Alert" },
];
