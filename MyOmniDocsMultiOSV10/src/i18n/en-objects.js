// The word processor's table, picture and review tools (wordobjects.js).
export default {
  'submenu.tableCalc': 'Formulas and filling', 'submenu.tableSize': 'Size and fitting', 'submenu.tableChange': 'Split, join and turn',
  'cmd.tableStyles': 'Table styles…', 'cmd.tableFormula': 'Formula…', 'cmd.tableRecalc': 'Recalculate formulas', 'cmd.blockSum': 'Block sum', 'cmd.blockAverage': 'Block average', 'cmd.blockProduct': 'Block product',
  'cmd.cellSeries': 'Fill series in table', 'cmd.tableRowsEven': 'Even row heights', 'cmd.tableColsEven': 'Even column widths', 'cmd.tableFitContent': 'Fit to content', 'cmd.tableFitPage': 'Fit to page width', 'cmd.tableFitFixed': 'Fixed column widths',
  'cmd.splitCells': 'Split cells…', 'cmd.tableBreak': 'Split table', 'cmd.tableJoin': 'Join with the table below', 'cmd.tableToText': 'Table to text…', 'cmd.tableTranspose': 'Swap rows and columns', 'cmd.tableSort': 'Sort table…',
  'cmd.cellBorders': 'Cell borders and pattern…', 'cmd.cellOptions': 'Cell options…', 'cmd.tableOptions': 'Table options…',

  'tableStyle.accent': 'Accent header',
  'tableForm.lines': 'Lines', 'tableForm.band': 'Bands', 'tableForm.block': 'Blocks', 'tableForm.frame': 'Frame', 'tableForm.ledger': 'Ledger', 'tableForm.column': 'Columns', 'tableForm.soft': 'Soft', 'tableForm.night': 'Dark',
  'tableColor.blue': 'Blue', 'tableColor.teal': 'Teal', 'tableColor.green': 'Green', 'tableColor.amber': 'Amber', 'tableColor.red': 'Red', 'tableColor.violet': 'Violet', 'tableColor.gray': 'Gray',
  'look.parts': 'Parts shown', 'look.h': 'Header row', 'look.t': 'Total row', 'look.f': 'First column', 'look.l': 'Last column', 'look.b': 'Banded rows', 'look.c': 'Banded cols',
  'styles.all': 'All', 'styles.basic': 'Basic', 'styles.colors': 'Colors',

  'formula.cell': 'Cell', 'formula.formula': 'Formula', 'formula.format': 'Number format', 'formula.plain': 'As it is',
  'formula.note': 'For example: =SUM(ABOVE) · =AVERAGE(LEFT) · =B2*C2 · =SUM(B2:B5)/2 · =IF(C2>10,1,0). The cell at the top left is A1. Functions: SUM AVERAGE PRODUCT MIN MAX COUNT ROUND INT ABS MOD SIGN IF AND OR NOT',
  'formula.none': 'No table in this document has a formula.', 'formula.done': 'Recalculated. {n} values changed.',
  'formula.error.syntax': 'The formula cannot be read.', 'formula.error.ref': 'It names a cell the table does not have.', 'formula.error.div': 'A division by zero.', 'formula.error.name': 'An unknown function.', 'formula.error.cycle': 'The formula refers to itself.',
  'block.SUM': 'Sum', 'block.AVERAGE': 'Average', 'block.PRODUCT': 'Product', 'block.empty': 'There are no numbers in the selected cells.', 'block.result': '{name} {value} ({n} numbers). To put the result in, select an empty row or column as well.',
  'series.hint': 'Select the cells to fill: the empty ones go on from the values before them.',
  'table.no': 'This cannot be done with this table.', 'table.breakHint': 'A table splits from its second row on, where no merged cell is cut.', 'table.joinHint': 'There is no table right below to join.',
  'toText.separator': 'Between cells', 'toText.tab': 'Tab', 'toText.comma': 'Comma', 'toText.semicolon': 'Semicolon', 'toText.bar': 'Bar', 'toText.paragraph': 'A paragraph per cell',

  'cellB.sides': 'Sides', 'cellB.keep': 'Leave as they are', 'cellB.all': 'All lines', 'cellB.outer': 'Outside', 'cellB.inner': 'Inside', 'cellB.innerH': 'Inside, across', 'cellB.innerV': 'Inside, down', 'cellB.top': 'Top', 'cellB.right': 'Right', 'cellB.bottom': 'Bottom', 'cellB.left': 'Left',
  'cellB.line': 'Line', 'cellB.width': 'Line width (pt)', 'cellB.color': 'Line color', 'cellB.none': 'None', 'cellB.table': 'As the table draws it', 'cellB.diagonal': 'Diagonal lines', 'cellB.pattern': 'Pattern', 'cellB.patternColor': 'Pattern color',
  'lineStyle.solid': 'Solid', 'lineStyle.dashed': 'Dashed', 'lineStyle.dotted': 'Dotted', 'lineStyle.double': 'Double',
  'pattern.horizontal': 'Lines across', 'pattern.vertical': 'Lines down', 'pattern.down': 'Falling lines', 'pattern.up': 'Rising lines', 'pattern.cross': 'Grid', 'pattern.diagonal': 'Diagonal grid', 'pattern.p10': 'Dots 10%', 'pattern.p25': 'Dots 25%', 'pattern.p50': 'Dots 50%',
  'cellO.direction': 'Text direction', 'direction.across': 'Across', 'direction.down': 'Turned right', 'direction.up': 'Turned left', 'direction.vertical': 'Upright, downward',
  'cellO.noWrap': 'Keep on one line', 'cellO.own': 'Margins of its own', 'cellO.top': 'Top margin (pt)', 'cellO.right': 'Right margin (pt)', 'cellO.bottom': 'Bottom margin (pt)', 'cellO.left': 'Left margin (pt)',
  'tableO.captionSide': 'Caption', 'tableO.above': 'Above the table', 'tableO.below': 'Below the table', 'tableO.keepRows': 'Rows not broken by pages', 'tableO.spacing': 'Space between cells (pt)', 'tableO.indent': 'Indent from the left (pt)',
  'sort.by': 'Sort by', 'sort.then': 'Then by', 'sort.none': 'Nothing', 'sort.type': 'Kind of values', 'sort.auto': 'Automatic', 'sort.text': 'Text', 'sort.number': 'Numbers', 'sort.date': 'Dates', 'sort.order': 'Order', 'sort.asc': 'Ascending', 'sort.desc': 'Descending', 'sort.header': 'First row is a header', 'sort.case': 'Match case',
  'sort.merged': 'There are cells merged down, or too few rows to sort.',
};
