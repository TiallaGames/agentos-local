import json
import sys
import zipfile
from pathlib import Path

from openpyxl import Workbook
from pypdf import PdfWriter

root = Path(sys.argv[1])
root.mkdir(parents=True, exist_ok=True)

pptx = root / "broken-relationship.pptx"
with zipfile.ZipFile(pptx, "w") as archive:
    archive.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>')
    archive.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>')
    archive.writestr("ppt/presentation.xml", '<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>')
    archive.writestr("ppt/slides/slide1.xml", '<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>真实验收测试页</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>')
    archive.writestr("ppt/slides/_rels/slide1.xml.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/missing.png"/></Relationships>')

workbook = Workbook()
sheet = workbook.active
sheet.title = "Summary"
sheet["A1"] = 10
sheet["A2"] = 20
sheet["B1"] = "=SUM(A1:A2)"
sheet["B2"] = "=A1+#REF!"
workbook.calculation.calcMode = "manual"
workbook.save(root / "formula-errors.xlsx")

writer = PdfWriter()
writer.add_blank_page(width=612, height=792)
with (root / "blank-page.pdf").open("wb") as stream:
    writer.write(stream)

print(json.dumps({"fixtures": [str(pptx), str(root / "formula-errors.xlsx"), str(root / "blank-page.pdf")]}, ensure_ascii=False))
