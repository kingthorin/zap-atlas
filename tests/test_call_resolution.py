from atlas.call_resolution import resolve_call_sites
from atlas.java_parser import JavaParser


def _run(files):
    """files: {path: source}; returns (edges, stats, per-file results)."""
    parser = JavaParser()
    results = [parser.parse_file("fix", "sha", p, src) for p, src in files.items()]
    types, sites = {}, []
    for r in results:
        types.update(r.types)
        sites += r.call_sites
    edges, stats = resolve_call_sites(types, sites)
    return edges, stats, results


def _calls(edges):
    return {(e.source.split("#")[-1], e.target.split("fix:")[-1], e.evidence_type) for e in edges}


FILES = {
    "a/Base.java": "package a;\npublic class Base { public void inherited() {} public void dup(int x) {} }\n",
    "a/Util.java": "package a;\npublic class Util { public static void helper(String s) {} }\n",
    "b/Svc.java": '''package b;
import a.Base;
import a.Util;
public class Svc extends Base {
  private Base base;
  void run(Base param) {
    Util.helper("x");        // static call on an imported type
    base.inherited();        // field of declared type Base
    param.dup(1);            // parameter
    Base local = param; local.inherited();
    inherited();             // inherited, receiver-less
    super.dup(2);            // via super
    this.base.inherited();   // this.field
    new Base().inherited();  // object creation
    param.chain().x();       // chained: not resolved
    var v = param; v.dup(3); // var: not resolved
    java.util.List<String> l = null; l.size();  // type outside the dataset
  }
}
''',
}


def test_calls_resolve_through_declared_types_and_supertypes():
    edges, stats, results = _run(FILES)
    got = _calls(edges)
    run = "run(Base)"
    assert (run, "a.Util#helper(String)", "resolved") in got
    assert (run, "a.Base#inherited()", "resolved") in got
    assert (run, "a.Base#dup(int)", "resolved") in got
    assert stats["receiver_type_outside_dataset"] == 1          # l.size()
    assert stats["resolved"] >= 6
    # one edge per (caller, target) even though inherited() is called four times
    assert sum(1 for e in edges if e.target.endswith("Base#inherited()")) == 1


def test_chained_and_var_receivers_are_counted_not_guessed():
    _, _, results = _run(FILES)
    svc = next(r for r in results if r.path == "b/Svc.java")
    # v.dup(3) on a `var`; param.chain().x() starts at a typed parameter, so it goes to the cross-file pass,
    # which follows the chain (chain() does not exist on Base, so it is counted as not followed)
    assert svc.unresolved_calls == 1


def test_ambiguous_overloads_are_inferred():
    files = {"a/T.java": "package a;\nclass T { void f(int a) {} void f(long a) {} }\n",
             "a/U.java": "package a;\nclass U { void g(T t) { t.f(1); } }\n"}
    edges, stats, _ = _run(files)
    assert stats["inferred"] == 1 and {e.evidence_type for e in edges} == {"inferred"} and len(edges) == 2


def test_duplicate_type_names_are_not_resolved():
    parser = JavaParser()
    r1 = parser.parse_file("fix", "s", "x/A.java", "package a;\nclass A { void m() {} }\n")
    types = dict(r1.types)
    types["a.A"] = {**types["a.A"], "ambiguous": True}
    r2 = parser.parse_file("fix", "s", "x/B.java", "package a;\nclass B { void g(A a) { a.m(); } }\n")
    edges, stats = resolve_call_sites({**types, **r2.types}, r2.call_sites)
    assert edges == [] and stats["receiver_type_outside_dataset"] == 1


def test_statically_imported_members_resolve_or_count_as_external():
    files = {"u/Util.java": "package u;\npublic class Util { public static void helper(int a) {} }\n",
             "u/Use.java": ("package u2;\nimport static u.Util.helper;\nimport static org.junit.Assert.*;\n"
                            "class Use { void t() { helper(1); assertThat(1); } }\n")}
    edges, stats, _ = _run(files)
    assert {(e.target.split("fix:")[-1], e.evidence_type) for e in edges} == {("u.Util#helper(int)", "resolved")}
    assert stats["receiver_type_outside_dataset"] == 1   # assertThat -> org.junit.Assert is not in the dataset
    assert stats["type_in_dataset_method_not_found"] == 0


CHAIN = {
    "a/Model.java": "package a;\npublic class Model { static Model s; public static Model getSingleton() { return s; } public Opts getOpts() { return null; } }\n",
    "a/Opts.java": "package a;\npublic class Opts { public Cfg getCfg() { return null; } public java.util.List<Cfg> all() { return null; } public void save() {} }\n",
    "a/Cfg.java": "package a;\npublic class Cfg { public void apply() {} public <T> T gen() { return null; } }\n",
    "a/Over.java": "package a;\npublic class Over { public Cfg f(int x) { return null; } public Opts f(long x) { return null; } }\n",
    "b/Use.java": '''package b;
import a.Model;
import a.Opts;
import a.Over;
public class Use {
  Opts opts;
  Over over;
  void run() {
    Model.getSingleton().getOpts().save();   // static singleton, then two more steps
    opts.getCfg().apply();                   // one step from a field
    this.opts.getCfg().apply();              // this.field
    opts.all().size();                       // generic return type: not followed
    opts.getCfg().gen().apply();             // type-variable return type: not followed
    over.f(1).apply();                       // overloads with different return types: not followed
    java.util.Map.of().keySet().size();      // library: not followed
  }
}
''',
}


def test_chained_calls_follow_declared_return_types():
    edges, stats, _ = _run(CHAIN)
    got = _calls(edges)
    run = "run()"
    assert (run, "a.Opts#save()", "resolved") in got
    assert (run, "a.Cfg#apply()", "resolved") in got
    # opts.getCfg().apply() and this.opts.getCfg().apply() give one edge (same caller and target)
    assert sum(1 for e in edges if e.target.endswith("Cfg#apply()")) == 1
    # followed: getOpts() and save() on the singleton chain, the two apply() chains, gen() after getCfg(), and size() after
    # all() (that chain ends on java.util.List, which is outside the dataset)
    assert stats["chain_followed"] == 6
    # not followed: apply() after gen() (a type variable), apply() after the overloads, and keySet() and size() on a library
    assert stats["chain_not_followed"] == 4
    assert not any(e.target.endswith("size()") for e in edges)
    assert not any(e.target.endswith("Over#f(int)") or e.target.endswith("Over#f(long)") for e in edges if "apply" in e.target)


def test_dispatch_to_overrides():
    from atlas.call_resolution import dispatch_relationships
    parser = JavaParser()
    files = {
        "p/Plugin.java": "package p;\npublic interface Plugin { void scan(); void add(int x); void add(String s); }\n",
        "p/Base.java": "package p;\npublic abstract class Base implements Plugin { public void add(int x) {} public void start() { run(); } public void run() {} public void hook(String s) {} }\n",
        "p/Rule.java": "package p;\npublic class Rule extends Base { public void scan() {} public void add(String s) {} public void other() {} public void start() {} public void hook(String s) { System.out.println(s); } }\n",
        "p/Other.java": "package p;\npublic class Other extends Base { public void scan() {} public void start() {} }\n",
    }
    types = {}
    for path, src in files.items():
        types.update(parser.parse_file("fix", "sha", path, src).types)
    got = {(r.source.split("fix:")[-1], r.target.split("fix:")[-1], r.type) for r in dispatch_relationships(types)}
    assert ("p.Plugin#scan()", "p.Rule#scan()", "DISPATCHES_TO") in got
    assert ("p.Plugin#scan()", "p.Other#scan()", "DISPATCHES_TO") in got                  # every implementation, past Base
    assert ("p.Plugin#add(int)", "p.Base#add(int)", "DISPATCHES_TO") in got
    assert ("p.Plugin#add(String)", "p.Rule#add(String)", "DISPATCHES_TO") in got        # same arity, told apart by parameter type
    assert ("p.Plugin#add(int)", "p.Rule#add(String)", "DISPATCHES_TO") not in got
    assert ("p.Base#hook(String)", "p.Rule#hook(String)", "DISPATCHES_TO") in got                  # an empty body is a hook to override
    assert not any(s.endswith("start()") for s, _, _ in got)                              # has a body: no link to its overrides
    assert not any(t.endswith("other()") for _, t, _ in got)


def test_method_references_count_as_calls():
    files = {"a/Ref.java": '''package a;
import java.util.List;
public class Ref {
  void scan(List<String> l) { l.forEach(this::each); l.forEach(Ref::stat); l.forEach(super::toString); }
  void each(String s) {}
  static void stat(String s) {}
}
'''}
    edges, _stats, results = _run(files)
    got = {r.target.split("#")[-1].split("(")[0] for r in results[0].relationships if r.type == "CALLS"}
    got |= {t.split("#")[-1].split("(")[0] for _s, t, _e in _calls(edges)}
    assert {"each", "stat"} <= got
    assert "toString" not in got


def test_call_on_a_concrete_method_reaches_overrides_but_not_super_or_siblings():
    files = {
        "a/Base.java": "package a;\npublic class Base { void start() { run(); } void run() { x(); } void x() {} }\n",
        "a/Kid.java": "package a;\npublic class Kid extends Base { void run() { super.run(); } }\n",
        "a/Twin.java": "package a;\npublic class Twin extends Base { void run() { y(); } void y() {} }\n",
        "a/Use.java": "package a;\npublic class Use { void go(Kid k) { k.run(); } void any(Base b) { b.run(); } }\n",
    }
    edges, _stats, _ = _run(files)
    got = {(e.source.split("#")[-1].split("(")[0], e.target.split("#")[0].split(".")[-1]) for e in edges
           if e.target.split("#")[-1].startswith("run(")}
    assert ("start", "Kid") in got and ("start", "Twin") in got   # this.run() in Base
    assert ("go", "Kid") in got and ("go", "Twin") not in got                                 # Kid has no Twin below it
    assert ("any", "Kid") in got and ("any", "Twin") in got
    assert not any(a == "run" and b == "Twin" for a, b in got)                                # super.run() in Kid stays in Base


def test_inherited_member_type_names_resolve():
    files = {
        "a/Outer.java": "package a;\npublic class Outer { public interface Script { void run(); } }\n",
        "b/Sub.java": '''package b;
import a.Outer;
public class Sub extends Outer {
  public class Inner { void go(Script s) { s.run(); } }
}
''',
    }
    edges, _stats, _ = _run(files)
    assert any(e.source.endswith("Inner#go(Script)") and e.target.endswith("Outer.Script#run()") for e in edges)


def test_field_chains_and_inherited_nested_return_types_are_followed():
    files = {
        "a/Host.java": "package a;\npublic class Host { public void found(int x) {} }\n",
        "a/Plugin.java": '''package a;
public abstract class Plugin {
  Host parent;
  public class Builder { Plugin plugin; public void raise() { plugin.parent.found(1); } }
  public Builder newAlert() { return new Builder(); }
}
''',
        "b/Rule.java": '''package b;
import a.Plugin;
public class Rule extends Plugin {
  private Builder build() { return newAlert(); }
  void scan() { build().raise(); }
}
''',
    }
    edges, _stats, _ = _run(files)
    got = {(e.source.split("#")[-1], e.target.split("#")[-1]) for e in edges}
    assert ("raise()", "found(int)") in got      # plugin.parent.found(...): variable, then field, then the call
    assert ("scan()", "raise()") in got          # build().raise(): build() returns Builder, which Rule inherits from Plugin
