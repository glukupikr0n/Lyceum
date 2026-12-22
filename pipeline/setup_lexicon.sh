#!/usr/bin/env bash
# Morpheus(MPL 2.0)를 빌드하고 사전 XML을 내려받는다. 버전은 커밋으로 고정한다.
#  LSJ, Lewis & Short, Middle Liddell: Perseus (CC BY-SA)
#  Autenrieth: Perseus 입력본, alpheios-project/aut.  Abbott-Smith: 퍼블릭 도메인
# 필요: git, curl, make, gcc, flex
set -euo pipefail
cache="${LYCEUM_CACHE:-$(cd "$(dirname "$0")/.." && pwd)/.cache}"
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
