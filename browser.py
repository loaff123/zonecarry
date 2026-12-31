"""Black box subpath tests. Use --live after deployment, with the same staged files."""
import argparse
import re
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import subprocess
import threading
from urllib.parse import urljoin
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
from release import ROOT, WEB


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextmanager
def serve(path, live):
    if live:
        yield 'https://loaff123.github.io/zonecarry/'
        return
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=path)) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield f'http://127.0.0.1:{server.server_port}/zonecarry/'
        finally:
            server.shutdown()


def run(browser, base, width, height, folder, axe):
    page = browser.new_page(viewport=dict(width=width, height=height), has_touch=width<=390)
    page.set_default_timeout(8000)
    errors, hits, scans = [], set(), []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type in ('warning','error') else None)
    page.on('requestfailed', lambda r: errors.append((r.url,r.failure)))
    page.on('response',lambda r:hits.add(r.url) if r.ok or r.status==304 else errors.append(r.status))
    loc=page.locator

    def layout():
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    def audit(stage):
        if not axe:
            return
        if not page.evaluate("typeof axe === 'object'"):
            page.add_script_tag(path=axe)
        result=page.evaluate("""async () => {
          const a=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})
          return {pass:a.passes.length, review:a.incomplete.flatMap(v=>v.nodes.map(n=>[v.id,n.target[0]])),
            violations:a.violations.map(v=>[v.id,v.nodes.slice(0,2).map(n=>[n.target,n.failureSummary])])}
        }""")
        review=result.pop('review')
        # These are opaque white surfaces. Axe cannot resolve SVG image
        # backgrounds and the textarea resize handle covers its corner.
        for rule,selector in review:
            assert rule=='color-contrast' and (selector=='#points' or 'text' in selector),selector
        result['contrast']=page.evaluate(r'''selectors=>selectors.map(sel=>{
          const e=document.querySelector(sel), svg=e.tagName==='text'
          if(!svg && e.id!=='points')throw Error(sel)
          const style=getComputedStyle(e)
          const rgb=(svg?style.fill:style.color).match(/\d+/g).map(Number)
          const bg=getComputedStyle(svg?e.closest('section'):e).backgroundColor
          if(bg!=='rgb(255, 255, 255)')throw Error(bg)
          const v=rgb.map(x=>x/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4)
          return +(1.05/(.05+.2126*v[0]+.7152*v[1]+.0722*v[2])).toFixed(2)
        })''',[s for _,s in review])
        assert all(r>=4.5 for r in result['contrast'])
        scans.append([stage,result])
        assert not result['violations'],(width,stage,result)

    def save(sel):
        with page.expect_download() as info:
            loc(sel).click()
        return info.value.path().read_bytes()

    def load(data):
        loc('#file').set_input_files(dict(name='input.json',mimeType='application/json',buffer=data))

    page.goto(base,wait_until='networkidle')
    assert loc('html').get_attribute('lang')=='en'
    assert loc('tbody tr').count()==15 and '31.46%' in loc('#numbers').inner_text()
    assert {base,*[base+f for f in WEB if f.endswith(('.mjs','.css'))]}<=hits,hits
    layout()
    page.screenshot(path=folder/f'{width}.png',full_page=True)
    audit('default')
    assert save('#csv')==subprocess.check_output(['node','cli.mjs','demo','--csv'],cwd=ROOT)
    raw=save('#save')
    assert json.loads(raw)==json.loads((ROOT/'examples/flow.json').read_bytes())
    loc('#pickR1').press('Enter')
    assert '10.32%' in loc('#numbers').inner_text()
    loc('#pick').press('Enter')
    assert '11.24%' in loc('#numbers').inner_text()
    loc('#cursor').press('Home')
    assert loc('#cursor').input_value()=='1'
    loc('#breakTitle').press('Enter')
    assert 'No hit' in loc('#causes').inner_text()
    loc('#switches button').first.press('Space')
    assert loc('#switches button').first.get_attribute('aria-pressed')=='true'
    loc('#lang').click()
    assert loc('html').get_attribute('lang')=='zh-CN'
    layout()
    audit('zh')
    loc('#streak').click()
    assert loc('#pick').is_visible()
    page.evaluate('window.scrollTo(0,0)')
    page.screenshot(path=folder/f'{width}-zh.png',full_page=True)
    loc('#horizon').fill('1')
    loc('#step').fill('0')
    assert loc('#csv').is_disabled()
    loc('#apply').click()
    loc('tbody button').filter(has_text=re.compile('^R4$')).click()
    assert '50.00%' in loc('#numbers').inner_text()
    loc('#points').fill('0.1, 0.3, 0.3, 0.4, .6, .3, .1, .7')
    loc('#apply').click()
    assert '#8' in loc('#summary').inner_text() and loc('#pick').is_hidden()
    assert loc('#result').is_hidden()
    layout()
    audit('prior')
    loc('#empty').click()
    loc('#points').fill('NaN,4')
    loc('#apply').click()
    assert loc('#csv').is_disabled() and '检查输入' in loc('#alert').inner_text()
    load(b'{')
    page.wait_for_function("document.querySelector('#alert').textContent.includes('JSON')")
    load(raw)
    page.wait_for_function("document.querySelector('#numbers').textContent.includes('31.46%')")
    assert save('#save')==raw
    loc('#cap').fill('0')
    loc('#step').fill('0.33')
    loc('#apply').press('Enter')
    assert '没有组合' in loc('#summary').inner_text()
    assert json.loads(save('#save'))['step']==33
    layout()
    precise={**json.loads(raw),'cap':0.31455304644231535}
    load(json.dumps(precise).encode())
    page.wait_for_function("document.querySelector('#cap').value>30")
    loc('#apply').click()
    assert json.loads(save('#save'))==precise
    page.reload(wait_until='networkidle')
    assert '31.46%' in loc('#numbers').inner_text() and loc('html').get_attribute('lang')=='en'
    assert not errors and all(s.startswith(base) for s in hits),(errors,hits)
    print(json.dumps(dict(width=width, height=height, scans=scans, errors=errors,
                          resources=sorted(s[len(base):] for s in hits))),flush=True)
    page.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('output',type=Path)
    parser.add_argument('--live',action='store_true')
    parser.add_argument('--axe',type=Path)
    args=parser.parse_args()
    args.output.mkdir(exist_ok=True,parents=True)
    target=args.output/'stage'/'zonecarry'
    target.mkdir(exist_ok=True,parents=True)
    for f in WEB:
        shutil.copyfile(ROOT/f,target/f)
    assert sorted(p.name for p in target.iterdir())==sorted(WEB)
    with serve(target.parent,args.live) as base,sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=shutil.which('chromium'))
        print('Chromium',b.version,'live' if args.live else 'staged')
        for f in WEB:
            if f=='.nojekyll':
                continue
            with urlopen(urljoin(base, '' if f=='index.html' else f),timeout=20) as r:
                assert r.status==200 and r.read()==(ROOT/f).read_bytes(),(f,r.status)
        for w,h in [(1366,900),(390,844),(320,740),(768,1024)]:
            run(b,base,w,h,args.output,args.axe)
        b.close()
