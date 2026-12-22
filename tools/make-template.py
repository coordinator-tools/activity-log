"""Keep only the reference header/styles. Never publish source record data."""
import sys
import copy
import zipfile
import xml.etree.ElementTree as E
from pathlib import Path

source,destination=map(Path,sys.argv[1:])
ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
q=lambda s:'{'+ns+'}'+s
E.register_namespace('',ns)
with zipfile.ZipFile(source) as archive:
    strings=E.fromstring(archive.read('xl/sharedStrings.xml'))
    headerdoc=E.fromstring(archive.read('xl/worksheets/sheet2.xml'))
    first=next(r for r in headerdoc.find(q('sheetData')) if r.get('r')=='1')
    used=sorted({int(c.find(q('v')).text) for c in first if c.get('t')=='s'})
    remap={v:i for i,v in enumerate(used)}
    clean=E.Element(q('sst'),{'count':str(len(used)),'uniqueCount':str(len(used))})
    for i in used:clean.append(copy.deepcopy(strings[i]))
    destination.parent.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(destination,'w',zipfile.ZIP_DEFLATED) as out:
        for item in archive.infolist():
            name=item.filename
            if name.startswith(('docProps/','xl/persons/','xl/printerSettings/','xl/worksheets/_rels/')):continue
            data=archive.read(name)
            if name=='xl/sharedStrings.xml':data=E.tostring(clean,encoding='utf-8',xml_declaration=True)
            elif name.startswith('xl/worksheets/') and name.endswith('.xml'):
                root=E.fromstring(data);sheetdata=root.find(q('sheetData'))
                for row in list(sheetdata):
                    if name!='xl/worksheets/sheet2.xml' or row.get('r')!='1':sheetdata.remove(row)
                    else:
                        for cell in row:
                            if cell.get('t')=='s':cell.find(q('v')).text=str(remap[int(cell.find(q('v')).text)])
                dimension=root.find(q('dimension'))
                if dimension is not None:dimension.set('ref','A1:J1')
                for n in root.iter():
                    n.attrib.pop('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id',None)
                data=E.tostring(root,encoding='utf-8',xml_declaration=True)
            elif name.endswith('.rels') or name=='[Content_Types].xml':
                root=E.fromstring(data)
                for n in list(root):
                    target=n.get('Target',n.get('PartName',''))
                    if any(s in target for s in ('docProps','persons','printerSettings')):root.remove(n)
                data=E.tostring(root,encoding='utf-8',xml_declaration=True)
            out.writestr(name,data)
print('Clean header-only template saved:',destination)
