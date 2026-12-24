import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Layout } from "./components/layout";
import Home from "./pages/home";
import Repositories from "./pages/repositories";
import History from "./pages/history";
import { Suspense, lazy, useEffect, useState } from "react";
import Profile from "./pages/profile";
import { Scope, ScopeContext, firstSegment, resolveScope } from "./lib/scope";
import { Loading } from "./components/ui";
const GraphPage = lazy(() => import("./pages/graph"));
import Timeline from "./pages/timeline";
import Code from "./pages/code";
import LineagePage from "./pages/lineage";
import FilePage from "./pages/file";
import PackagesPage from "./pages/packages";
import ExplorerPage from "./pages/explorer";
import FilesPage from "./pages/files";
import Search from "./pages/search";
import Stories, { StoryDetail } from "./pages/stories";
import CommitPage from "./pages/commit";
import AddOnPage from "./pages/addon";
import ModulePage from "./pages/module";
import SymbolPage from "./pages/symbol";
import DocPage from "./pages/doc";
import Releases, { ReleasePage } from "./pages/releases";
import NotFound from "./pages/notfound";

export default function App() {
  // An address that starts with a contributor's name (/kingthorin/graph) scopes the site to them: the router's base path includes the name, so every link keeps it.
  const [scope, setScope] = useState<Scope | null | undefined>(undefined);
  useEffect(() => { resolveScope(firstSegment()).then(setScope, () => setScope(null)); }, []);
  if (scope === undefined) return <Loading />;
  const base = import.meta.env.BASE_URL;
  return (
    <ScopeContext.Provider value={scope}>
    <BrowserRouter basename={scope ? `${base.replace(/\/$/, "")}/${encodeURIComponent(scope.slug)}` : base} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Layout>
        <Routes>
          <Route path="/" element={scope ? <Profile /> : <Home />} />
          <Route path="/repositories" element={<Repositories />} />
          <Route path="/history" element={<History />} />
          <Route path="/timeline" element={<Timeline />} />
          <Route path="/graph" element={<Suspense fallback={<Loading />}><GraphPage /></Suspense>} />
          <Route path="/source" element={<Code />} />
          <Route path="/lineage" element={<LineagePage />} />
          <Route path="/file" element={<FilePage />} />
          <Route path="/files" element={<FilesPage />} />
          <Route path="/packages" element={<PackagesPage />} />
          <Route path="/code" element={<ExplorerPage />} />
          <Route path="/search" element={<Search />} />
          <Route path="/stories" element={<Stories />} />
          <Route path="/stories/:slug" element={<StoryDetail />} />
          <Route path="/commit/:repo/:sha" element={<CommitPage />} />
          <Route path="/addon/:id" element={<AddOnPage />} />
          <Route path="/module/:repo/*" element={<ModulePage />} />
          <Route path="/extension-points" element={<Navigate to="/source?tab=points" replace />} />
          <Route path="/releases" element={<Releases />} />
          <Route path="/release/:id" element={<ReleasePage />} />
          <Route path="/doc/:id" element={<DocPage />} />
          <Route path="/symbol/:id" element={<SymbolPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Layout>
    </BrowserRouter>
    </ScopeContext.Provider>
  );
}
