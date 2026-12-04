from atlas.help_nav import discover_help_nav


def test_toc_and_index_targets_become_doc_ids_through_the_map(tmp_path):
    help_dir = tmp_path / "addOns/x/src/main/javahelp/pkg/help"
    (help_dir / "contents").mkdir(parents=True)
    (help_dir / "map.jhm").write_text('<map><mapID target="x" url="contents/x.html"/><mapID target="y" url="contents/y.html#a"/><mapID target="img" url="contents/i.png"/></map>')
    (help_dir / "toc.xml").write_text('<toc><tocitem text="X" target="x"><tocitem text="I" target="img"/></tocitem></toc>')
    (help_dir / "index.xml").write_text('<index><indexitem text="y" target="y"/><indexitem text="z" target="missing"/></index>')
    (tmp_path / "addOns/x/src/main/javahelp/pkg/help_fr_FR").mkdir()
    (tmp_path / "addOns/x/src/main/javahelp/pkg/help_fr_FR/toc.xml").write_text('<toc><tocitem target="x"/></toc>')
    nav = discover_help_nav("r", tmp_path, tmp_path / "addOns/x/src/main/javahelp")
    base = "doc:r:addOns/x/src/main/javahelp/pkg/help/contents/"
    assert nav == {"toc": {base + "x.html"}, "index": {base + "y.html"}}
