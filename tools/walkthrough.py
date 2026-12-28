import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

pw = sync_playwright().start()
br = pw.chromium.launch(
    executable_path=os.getenv("CHROMIUM"),
    args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
)
ctx = br.new_context(
    viewport={"width": 1280, "height": 840},
    accept_downloads=True,
    **(
        {
            "record_video_dir": "recordings",
            "record_video_size": {"width": 1280, "height": 840},
        }
        if os.getenv("RECORD")
        else {}
    ),
)
p = ctx.new_page()
p.set_default_timeout(90000)
errors = []
p.on("pageerror", lambda err: errors.append(str(err)))
# The offline demo must not contact any other site.
p.on(
    "request",
    lambda r: (
        errors.append(f"external request: {r.url}")
        if r.url.startswith(("http:", "https:", "ws:", "wss:"))
        and "://127.0.0.1:8877/" not in r.url
        else None
    ),
)
p.on(
    "response",
    lambda r: (
        print("HTTP", r.status, r.url, flush=True)
        if r.status >= 400 and r.status != 503
        else None
    ),
)


def button(name):
    return p.get_by_role("button", name=name, exact=True).first


def click(name):
    print(name, flush=True)
    button(name).click()
    p.wait_for_timeout(500)


def focus(loc):
    loc.evaluate("el=>el.scrollIntoView({block:'center'})")
    p.wait_for_timeout(500)


def snap(name):
    p.wait_for_timeout(1200)
    p.screenshot(path=f"recordings/{name}.png")


def run():
    p.goto("http://127.0.0.1:8877/quotes")
    p.get_by_text("HG-0002", exact=True).first.wait_for()
    snap("pipeline")
    p.get_by_role("link", name="New Quote", exact=True).first.click()
    click("AI RFQ Intake")
    click("Extract Structured BOM")
    button("Apply to Quote").wait_for()
    snap("intake")
    click("Apply to Quote")
    click("AI Site-Plan Takeoff")
    p.get_by_text(re.compile("Warehouse A .*Clean Vector")).first.click()
    click("Measure Site Plan")
    button("Apply Sized System to Quote").wait_for()
    p.wait_for_timeout(1800)
    click("Apply Sized System to Quote")
    focus(button("3D View"))
    click("3D View")
    p.locator("canvas").first.wait_for()
    focus(p.locator("canvas").first)
    snap("roof")
    discount = p.locator('input[max="25"]').first
    focus(discount)
    discount.fill("25")
    p.wait_for_timeout(900)
    click("Save Quote")
    p.wait_for_url(re.compile(r".*/quotes/(?!new)[^/]+$"))
    click("Manager")
    focus(button("Approve"))
    expect(button("sent")).to_be_disabled()
    snap("approval")
    click("Approve")
    expect(button("sent")).to_be_enabled()
    p.wait_for_timeout(1000)
    with p.expect_download() as dl:
        click("Proposal PDF")
    Path("recordings").mkdir(exist_ok=True)
    dl.value.save_as("recordings/proposal.pdf")
    assert Path("recordings/proposal.pdf").read_bytes().startswith(b"%PDF-")
    click("sent")
    p.wait_for_timeout(1400)
    assert not errors, errors


try:
    run()
except Exception:
    print(
        errors,
        p.locator("body").inner_text()[-600:],
        p.locator("button").all_inner_texts()[:20],
    )
    p.screenshot(path="recordings/failure.png")
    raise
finally:
    ctx.close()
    if os.getenv("RECORD"):
        p.video.save_as("recordings/walkthrough.webm")
    br.close()
    pw.stop()
