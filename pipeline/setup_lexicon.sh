#!/usr/bin/env bash
# Morpheus(MPL 2.0)를 빌드하고 사전 XML을 내려받는다. 버전은 커밋으로 고정한다.
#  LSJ, Lewis & Short, Middle Liddell: Perseus (CC BY-SA)
#  트리뱅크: AGLDT (CC BY-SA), PROIEL·Gorman (CC BY-NC-SA, 비상업)
#  Autenrieth: Perseus 입력본, alpheios-project/aut.  Abbott-Smith: 퍼블릭 도메인
# 필요: git, curl, make, gcc, flex, libfl-dev (flex 라이브러리)
set -euo pipefail
cache="${LYKEION_CACHE:-$(cd "$(dirname "$0")/.." && pwd)/.cache}"
morpheus_commit=ab6898ffed335fc6169fa02c9940657a9b5a78e0
mkdir -p "$cache/lexica"

if [ ! -x "$cache/morpheus/bin/cruncher" ]; then
  rm -rf "$cache/morpheus"
  git init -q "$cache/morpheus"
  git -C "$cache/morpheus" fetch -q --depth 1 https://github.com/perseids-tools/morpheus "$morpheus_commit"
  git -C "$cache/morpheus" checkout -q FETCH_HEAD
  (cd "$cache/morpheus/src" && CFLAGS='-std=gnu89 -fcommon' make >../build.log 2>&1 && make install >>../build.log 2>&1) \
    || { tail -30 "$cache/morpheus/build.log"; exit 1; }
fi

raw=https://raw.githubusercontent.com
lexica=$raw/PerseusDL/lexica/1c34cdf756c63cf37db61bd366d733431dbd7aa0/CTS_XML_TEI/perseus/pdllex
fetch() { [ -s "$2" ] || { curl -fsSL --retry 3 -o "$2.part" "$1" && mv "$2.part" "$2"; }; }
for i in $(seq 1 27); do fetch "$lexica/grc/lsj/grc.lsj.perseus-eng$i.xml" "$cache/lexica/lsj$i.xml"; done
fetch "$lexica/lat/ls/lat.ls.perseus-eng2.xml" "$cache/lexica/ls.xml"
fetch "$raw/PerseusDL/canonical-pdlrefwk/02768b0c37d6102be4899fc0eb57f9d348195243/data/viaf66541464/001/viaf66541464.001.perseus-eng1.xml" "$cache/lexica/ml.xml"
fetch "$raw/alpheios-project/aut/7c6322e1f7a9cca9c40f9ac9c12c844893744d79/db/lexica/grc/aut/uautenrieth.xml" "$cache/lexica/autenrieth.xml"
fetch "$raw/translatable-exegetical-tools/Abbott-Smith/8c00cb244761aa23659421a8cbbbf7a3b27b7d59/abbott-smith.tei.xml" "$cache/lexica/abbott-smith.xml"

# 사람이 단 문맥 분석(트리뱅크)
tb="$cache/treebanks"
mkdir -p "$tb/proiel"
if [ ! -d "$tb/agldt/v2.1" ]; then
  rm -rf "$tb/agldt"
  git init -q "$tb/agldt"
  git -C "$tb/agldt" sparse-checkout set v2.1
  git -C "$tb/agldt" fetch -q --depth 1 https://github.com/PerseusDL/treebank_data bf4334f0af5e13d16b04c1cccd6237e683ac6f5f
  git -C "$tb/agldt" checkout -q FETCH_HEAD
fi
for f in caes-gal cic-att cic-off latin-nt; do
  fetch "$raw/proiel/proiel-treebank/8e388967a1335ed12335ddc655fe46993ee7d57a/$f.xml" "$tb/proiel/$f.xml"
done
fetch "$raw/vgorman1/Greek-Dependency-Trees/431027342f17f829f34b997166300e760df74480/xml%20versions/plato%20apology.xml" "$tb/gorman-apology.xml"
