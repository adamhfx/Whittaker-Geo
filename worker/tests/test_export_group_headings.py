"""Export grouping uses visible geometry and never overwrites result values."""
import tempfile
import unittest
from pathlib import Path

import openpyxl
import xlsxwriter

from worker.export_layout import write_compact_output
from worker.chart_colors import production_series_color


class ExportGroupHeadingsTest(unittest.TestCase):
    def test_product_series_colors_match_web_identity(self):
        for name in ("Gas", "Natural gas (MMboe)", "NG"):
            self.assertEqual(production_series_color(name), "#b83232")
        for name in ("Oil", "Oil / Liquids", "Condensate"):
            self.assertEqual(production_series_color(name), "#267348")
        self.assertIsNone(production_series_color("Contractor cash flow"))

    def export(self, source, hidden_columns, target):
        book = xlsxwriter.Workbook(str(target), {"strings_to_formulas": False})
        output = book.add_worksheet("Annual OUTPUT")
        write_compact_output(book, source, output, {"bounds": (3, 4, 12, 7)},
                             hidden_columns, set(), {}, lambda value: value)
        book.close()

    def test_dense_groups_merge_until_next_heading_and_center(self):
        source = openpyxl.Workbook().active
        # Six headings in ten columns fails the old sparse-title heuristic.
        for address, value in {"C4": "Year", "D4": "Capex", "G4": "Opex",
                               "I4": "Revenue", "K4": "Fiscal", "L4": "Total",
                               "C5": "Project", "D5": "Drilling", "E5": "Facilities",
                               "G5": "Fixed", "H5": "Variable", "I5": "Oil",
                               "J5": "Gas", "K5": "Tax", "L5": "Cash flow",
                               "C6": 1, "D6": 1234.5, "E6": 0, "G6": -35,
                               "H6": 50, "I6": 9000, "J6": 6000, "K6": 0.18,
                               "L6": 100, "C7": 2, "D7": 4567.89}.items():
            source[address] = value
        source["D6"].number_format = "#,##0.00"
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "groups.xlsx"
            self.export(source, {6}, target)
            result = openpyxl.load_workbook(target, data_only=False)
            sheet = result.active
            self.assertIn("B1:C1", {str(span) for span in sheet.merged_cells.ranges})
            self.assertIn("D1:E1", {str(span) for span in sheet.merged_cells.ranges})
            self.assertIn("F1:G1", {str(span) for span in sheet.merged_cells.ranges})
            self.assertEqual(sheet["B1"].value, "Capex")
            self.assertEqual(sheet["D1"].value, "Opex")
            for address in ("B1", "D1", "F1"):
                self.assertEqual(sheet[address].alignment.horizontal, "center")
            self.assertEqual(sheet["B3"].value, 1234.5)
            self.assertEqual(sheet["B3"].number_format, "#,##0.00")
            self.assertEqual(sheet["C3"].value, 0)
            self.assertEqual(sheet["D3"].value, -35)
            self.assertEqual(sheet["B4"].value, 4567.89)
            self.assertEqual(sheet.freeze_panes, "B3")
            self.assertFalse(any(cell.data_type == "f" for row in sheet for cell in row))
            result.close()

    def test_numeric_cells_stop_heading_merges(self):
        source = openpyxl.Workbook().active
        source["C4"] = "Summary"
        source["D4"] = 42
        source["E4"] = "Another result"
        source["F4"] = 98
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "summary.xlsx"
            self.export(source, set(), target)
            result = openpyxl.load_workbook(target)
            self.assertEqual(result.active["B1"].value, 42)
            self.assertEqual(result.active["D1"].value, 98)
            self.assertEqual(len(result.active.merged_cells.ranges), 0)
            result.close()


if __name__ == "__main__":
    unittest.main()
