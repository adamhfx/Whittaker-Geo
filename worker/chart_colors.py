"""Match production colors in the web charts and newly generated XLSX charts."""
import re


def production_series_color(name):
    gas = bool(re.search(r"\b(?:gas|NG)\b", name, re.I))
    oil = bool(re.search(r"\b(?:oil|liquids?|condensate)\b", name, re.I))
    if gas and not oil:
        return "#b83232"
    if oil and not gas:
        return "#267348"
    return None
