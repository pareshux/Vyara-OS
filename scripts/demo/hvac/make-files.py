"""ARCH-008 — sample documents and photos for the HVAC demo company.

Writes the files the demo seed points at (gate documents and POD photos) into
an output folder:  python3 make-files.py <out-dir>
Every file is marked as a demo document.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

COMPANY = "Sheetalam Climate Systems Pvt Ltd"

DOCS = {
    "vatsalya-shop-drawings-rev-c.pdf": ("Shop drawings — Rev-C (approved)", "Vatsalya Hospital — new block, 600 TR central plant",
        [["Drawing", "Title", "Rev", "Status"],
         ["SCS-VMH-M-101", "Ducting layout — floors 1 to 4", "C", "Approved by Prism MEP"],
         ["SCS-VMH-M-102", "Ducting layout — floors 5 to 7 and OT", "C", "Approved by Prism MEP"],
         ["SCS-VMH-M-201", "Chilled water piping schematic", "C", "Approved by Prism MEP"],
         ["SCS-VMH-M-301", "Plant room layout (terrace)", "B", "Approved by Prism MEP"]]),
    "vatsalya-material-approvals.pdf": ("Material approval sheet", "Vatsalya Hospital — new block, 600 TR central plant",
        [["Item", "Make offered", "Status"],
         ["Screw chillers 300 TR", "Polar", "Approved"],
         ["Cooling towers", "FRP, counter-flow", "Approved"],
         ["Nitrile insulation 19 mm", "Class O", "Approved (sample signed)"],
         ["MS pipes C-class", "As per IS 1239", "Approved"],
         ["BMS controllers", "Apex Building Controls", "Approved"]]),
    "orbit-shop-drawings.pdf": ("Shop drawings (approved)", "Orbit Corporate Park, Tower B — 500 TR",
        [["Drawing", "Title", "Rev", "Status"],
         ["SCS-OCP-M-101", "Typical floor ducting (floors 1–12)", "B", "Approved"],
         ["SCS-OCP-M-201", "Chilled water riser", "B", "Approved"],
         ["SCS-OCP-M-301", "Roof chiller layout", "A", "Approved"]]),
    "orbit-pressure-test.pdf": ("Hydro-test and duct leakage report", "Orbit Corporate Park, Tower B — 500 TR",
        [["Test", "Requirement", "Result"],
         ["Hydro test, CHW piping", "10 bar for 24 h, no drop", "Passed — 10.0 bar held"],
         ["Duct leakage, floors 1–6", "SMACNA class B", "Passed"],
         ["Duct leakage, floors 7–12", "SMACNA class B", "Passed"]]),
    "aaroha-shop-drawings.pdf": ("Cleanroom layout and ducting (approved)", "Aaroha Life Sciences — cleanroom & process cooling",
        [["Drawing", "Title", "Rev", "Status"],
         ["SCS-ALS-M-101", "Cleanroom zoning and pressure cascade", "B", "Approved"],
         ["SCS-ALS-M-102", "Supply and return ducting", "B", "Approved"]]),
    "aaroha-pressure-test.pdf": ("Hydro-test and DOP test report", "Aaroha Life Sciences — cleanroom & process cooling",
        [["Test", "Requirement", "Result"],
         ["Hydro test, CHW piping", "10 bar for 24 h", "Passed"],
         ["HEPA filter DOP test", "≤ 0.01% penetration", "Passed — all 38 filters"]]),
    "aaroha-tab-report.pdf": ("Testing, adjusting & balancing — cleanroom validation", "Aaroha Life Sciences — cleanroom & process cooling",
        [["Room", "Design pressure", "Measured", "Particle count (ISO-8)"],
         ["Granulation", "+15 Pa", "+16 Pa", "Within limit"],
         ["Compression", "+10 Pa", "+11 Pa", "Within limit"],
         ["Coating", "+10 Pa", "+10 Pa", "Within limit"],
         ["Corridor", "+5 Pa", "+6 Pa", "Within limit"]]),
    "aaroha-handover-certificate.pdf": ("Handover certificate", "Aaroha Life Sciences — cleanroom & process cooling",
        [["Item", "Status"],
         ["Snag list", "All points closed"],
         ["As-built drawings", "Handed over (2 sets + soft copy)"],
         ["O&M manuals", "Handed over"],
         ["Operator training", "Done — 6 operators"],
         ["Defect liability period", "12 months from handover"]]),
    # STAB-21 drawing register: one sheet per drawing revision.
    **{f: (t, proj, [["Drawing", "Title", "Rev", "Status"], [num, title, rev, status]])
       for f, t, proj, num, title, rev, status in [
        ("vatsalya-m101-rev-a.pdf", "Shop drawing", "Vatsalya Hospital — new block, 600 TR central plant", "SCS-VMH-M-101", "Ducting layout — floors 1 to 4", "A", "Rejected — see comments"),
        ("vatsalya-m101-rev-b.pdf", "Shop drawing", "Vatsalya Hospital — new block, 600 TR central plant", "SCS-VMH-M-101", "Ducting layout — floors 1 to 4", "B", "Approved with comments"),
        ("vatsalya-m201-rev-a.pdf", "Shop drawing", "Vatsalya Hospital — new block, 600 TR central plant", "SCS-VMH-M-201", "Chilled water piping schematic", "A", "Approved with comments"),
        ("vatsalya-m201-rev-b.pdf", "Shop drawing", "Vatsalya Hospital — new block, 600 TR central plant", "SCS-VMH-M-201", "Chilled water piping schematic", "B", "Approved"),
        ("vatsalya-m301-rev-a.pdf", "Shop drawing", "Vatsalya Hospital — new block, 600 TR central plant", "SCS-VMH-M-301", "Plant room layout (terrace)", "A", "Approved"),
        ("vatsalya-m101-approval-mail.pdf", "Approval — Prism MEP", "Vatsalya Hospital — new block, 600 TR central plant", "SCS-VMH-M-101", "Ducting layout — floors 1 to 4", "C", "Approved, Ar. Neeraj Kothari"),
        ("riverfront-m101-rev-a.pdf", "Shop drawing", "Riverfront Square mall, Nashik — 375 TR", "SCS-RSM-M-101", "Ducting layout — retail levels and food court", "A", "Rejected — see comments"),
        ("riverfront-m101-rev-b.pdf", "Shop drawing", "Riverfront Square mall, Nashik — 375 TR", "SCS-RSM-M-101", "Ducting layout — retail levels and food court", "B", "For approval"),
        ("riverfront-m201-rev-b.pdf", "Shop drawing", "Riverfront Square mall, Nashik — 375 TR", "SCS-RSM-M-201", "Refrigerant and drain piping", "B", "For approval"),
        ("riverfront-m301-rev-a.pdf", "Shop drawing", "Riverfront Square mall, Nashik — 375 TR", "SCS-RSM-M-301", "Roof chiller and AHU layout", "A", "Approved with comments"),
        ("orbit-m201-rev-b.pdf", "Shop drawing", "Orbit Corporate Park, Tower B — 500 TR", "SCS-OCP-M-201", "Chilled water riser", "B", "Approved"),
        ("sunrise-m001-r0.pdf", "Schematic", "Sunrise International School — auditorium block", "SCS-SIS-M-001", "Auditorium schematic layout", "R0", "Draft"),
    ]},
}

PHOTOS = {
    "vatsalya-plant-room.jpg": ("Plant room — chiller headers", (70, 110, 130)),
    "pod-vatsalya-chillers.jpg": ("Proof of delivery — 2 chillers, 2 cooling towers, 4 pumps", (110, 90, 60)),
    "pod-vatsalya-ducting.jpg": ("Proof of delivery — ducting and pipes", (90, 110, 90)),
    "pod-vatsalya-fcu.jpg": ("Proof of delivery — 120 FCUs, 12 AHUs", (100, 100, 120)),
    "pod-orbit-chillers.jpg": ("Proof of delivery — 4 chillers, pumps, BMS", (110, 90, 60)),
    "pod-orbit-bulk.jpg": ("Proof of delivery — AHUs, FCUs, ducting, piping", (90, 110, 90)),
    "pod-aaroha.jpg": ("Proof of delivery — cleanroom AHUs and chillers", (100, 100, 120)),
    "pod-smile.jpg": ("Proof of delivery — 6 cassettes, 4 splits", (120, 95, 95)),
    # STAB-22: photos posted with site updates and on site visits.
    "vatsalya-ducting-floor4.jpg": ("Ducting — floor 4 corridor", (95, 105, 120)),
    "vatsalya-panel-room.jpg": ("LT panel room — plaster and door pending", (125, 115, 95)),
    "smile-cassettes.jpg": ("Cassettes mounted — ground floor", (110, 110, 125)),
    "orbit-balancing.jpg": ("Air balancing — floor 7 readings", (85, 110, 115)),
    "visit-vatsalya-valves.jpg": ("Valve station — in progress", (80, 105, 125)),
    "visit-vatsalya-headers.jpg": ("Headers welded", (75, 100, 115)),
    "visit-vatsalya-fcu.jpg": ("FCUs hung — floor 2", (100, 105, 120)),
    "visit-aaroha-ahu.jpg": ("AHU belt and filter", (105, 115, 110)),
}


def pdf(path: Path, title: str, project: str, rows: list[list[str]]) -> None:
    s = getSampleStyleSheet()
    doc = SimpleDocTemplate(str(path), pagesize=A4, title=title, author=COMPANY)
    t = Table(rows, hAlign="LEFT")
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1F5E55")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#C9C5BD")),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    doc.build([
        Paragraph(COMPANY, s["Heading3"]),
        Paragraph(title, s["Title"]),
        Paragraph(project, s["Heading2"]),
        Spacer(1, 10),
        t,
        Spacer(1, 24),
        Paragraph("Demo document — sample data for a product demonstration. Names and figures are invented.", s["Italic"]),
    ])


def photo(path: Path, caption: str, tint: tuple[int, int, int]) -> None:
    w, h = 1280, 960
    img = Image.new("RGB", (w, h), tint)
    d = ImageDraw.Draw(img)
    for i in range(0, h, 6):  # soft vertical gradient
        shade = int(40 * i / h)
        d.line([(0, i), (w, i)], fill=(max(tint[0] - shade, 0), max(tint[1] - shade, 0), max(tint[2] - shade, 0)))
    # Simple shapes standing in for equipment.
    d.rectangle([180, 420, 620, 720], fill=(200, 200, 205), outline=(60, 60, 60), width=4)
    d.rectangle([700, 470, 1100, 720], fill=(185, 190, 195), outline=(60, 60, 60), width=4)
    for x in range(220, 600, 40):
        d.line([(x, 450), (x, 690)], fill=(120, 120, 125), width=3)
    d.rectangle([0, 720, w, h], fill=(150, 145, 135))
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 34)
        small = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 24)
    except OSError:
        font = small = ImageFont.load_default()
    d.rectangle([0, 0, w, 120], fill=(20, 20, 20))
    d.text((30, 25), caption, fill=(255, 255, 255), font=font)
    d.text((30, 75), f"{COMPANY} — demo photo", fill=(200, 200, 200), font=small)
    img.save(path, "JPEG", quality=82)


def main() -> None:
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "demo-files")
    out.mkdir(parents=True, exist_ok=True)
    for name, (title, project, rows) in DOCS.items():
        pdf(out / name, title, project, rows)
    for name, (caption, tint) in PHOTOS.items():
        photo(out / name, caption, tint)
    print(f"{len(DOCS)} documents and {len(PHOTOS)} photos in {out}")


if __name__ == "__main__":
    main()
