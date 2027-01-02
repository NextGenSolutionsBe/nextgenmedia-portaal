#!/usr/bin/env python3
"""Maakt de iconen van NGM Remote uit de ster van de huisstijl (public/merk/ster-*.png).

- build/icon.png            1024 px app-icoon: witte ster op een zwart vlak met afgeronde hoeken
- static/ster.png           96 px voor het koppelvenster
- assets/tray/trayTemplate(.png|@2x.png)   macOS-menubalk, offline (template: volgt licht/donker)
- assets/tray/tray-<kleur>(.png|@2x.png)   grijs, groen, oranje, rood: ster met gekleurde stip

Nodig: Pillow. Draai vanuit remote-agent/: python3 scripts/maak-iconen.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

HIER = Path(__file__).resolve().parent
ROOT = HIER.parent
MERK = ROOT.parent / "public" / "merk"

ZWART = (15, 15, 15, 255)
KLEUREN = {
    "grijs": (142, 142, 147, 255),
    "groen": (52, 199, 89, 255),
    "oranje": (255, 149, 0, 255),
    "rood": (229, 55, 43, 255),
}


def ster(kleur: str) -> Image.Image:
    return Image.open(MERK / f"ster-{kleur}.png").convert("RGBA")


def geschaald(img: Image.Image, maat: int) -> Image.Image:
    return img.resize((maat, maat), Image.LANCZOS)


def masker(img: Image.Image) -> Image.Image:
    """Alfa van de ster (de vorm), los van de kleur."""
    return img.split()[3]


def gekleurd(vorm: Image.Image, kleur) -> Image.Image:
    vlak = Image.new("RGBA", vorm.size, kleur)
    leeg = Image.new("RGBA", vorm.size, (0, 0, 0, 0))
    return Image.composite(vlak, leeg, vorm)


def app_icoon() -> None:
    maat = 1024
    vak = 824  # zoals de iconen van macOS: marge rondom
    straal = 185
    doek = Image.new("RGBA", (maat, maat), (0, 0, 0, 0))
    plek = (maat - vak) // 2
    # afgerond vlak, met 4x supersampling voor zachte randen
    groot = Image.new("L", (vak * 4, vak * 4), 0)
    ImageDraw.Draw(groot).rounded_rectangle((0, 0, vak * 4 - 1, vak * 4 - 1), radius=straal * 4, fill=255)
    rand = groot.resize((vak, vak), Image.LANCZOS)
    vlak = Image.new("RGBA", (vak, vak), ZWART)
    doek.paste(vlak, (plek, plek), rand)
    s = geschaald(ster("wit"), 470)
    doek.alpha_composite(s, ((maat - 470) // 2, (maat - 470) // 2))
    uit = ROOT / "build" / "icon.png"
    uit.parent.mkdir(parents=True, exist_ok=True)
    doek.save(uit)


def klein_icoon() -> None:
    maat = 96
    doek = Image.new("RGBA", (maat, maat), ZWART)
    s = geschaald(ster("wit"), 60)
    doek.alpha_composite(s, (18, 18))
    uit = ROOT / "static" / "ster.png"
    uit.parent.mkdir(parents=True, exist_ok=True)
    doek.save(uit)


def tray_iconen() -> None:
    uitmap = ROOT / "assets" / "tray"
    uitmap.mkdir(parents=True, exist_ok=True)
    bron = ster("zwart")
    for schaal, achter in ((1, ""), (2, "@2x")):
        maat = 16 * schaal
        # De ster iets kleiner dan het vak, zoals andere menubalkiconen.
        binnen = 14 * schaal
        vorm = masker(geschaald(bron, binnen))
        rand = (maat - binnen) // 2

        # macOS template: zwart met alfa
        t = Image.new("RGBA", (maat, maat), (0, 0, 0, 0))
        t.alpha_composite(gekleurd(vorm, (0, 0, 0, 255)), (rand, rand))
        t.save(uitmap / f"trayTemplate{achter}.png")

        for naam, kleur in KLEUREN.items():
            doek = Image.new("RGBA", (maat, maat), (0, 0, 0, 0))
            doek.alpha_composite(gekleurd(vorm, KLEUREN["grijs"]), (rand, rand))
            if naam != "grijs":
                # gekleurde stip rechtsonder, met een uitsparing zodat ze los van de ster staat
                d = 7 * schaal
                x0 = maat - d
                y0 = maat - d
                uitsparing = Image.new("L", (maat, maat), 0)
                ImageDraw.Draw(uitsparing).ellipse((x0 - schaal, y0 - schaal, maat, maat), fill=255)
                leeg = Image.new("RGBA", (maat, maat), (0, 0, 0, 0))
                doek = Image.composite(leeg, doek, uitsparing)
                ImageDraw.Draw(doek).ellipse((x0, y0, maat - 1, maat - 1), fill=kleur)
            doek.save(uitmap / f"tray-{naam}{achter}.png")


if __name__ == "__main__":
    app_icoon()
    klein_icoon()
    tray_iconen()
    print("iconen klaar")
