import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Layout } from "./components/layout";
import Home from "./pages/home";
import Repositories from "./pages/repositories";
import History from "./pages/history";
import { Suspense, lazy } from "react";
import { Loading } from "./components/ui";
const GraphPage = lazy(() => import("./pages/graph"));
import Timeline from "./pages/timeline";
import Code from "./pages/code";
import LineagePage from "./pages/lineage";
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
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Layout>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/repositories" element={<Repositories />} />
          <Route path="/history" element={<History />} />
          <Route path="/timeline" element={<Timeline />} />
          <Route path="/graph" element={<Suspense fallback={<Loading />}><GraphPage /></Suspense>} />
          <Route path="/source" element={<Code />} />
          <Route path="/lineage" element={<LineagePage />} />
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
  );
}
