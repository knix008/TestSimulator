// English: the word processor's own words (commands, inspector, navigator, page setup, review).
// Same keys as ko-doc.js; spread last, so it also replaces the shell's words where they differ.
export default {
  // app
  'app.name': 'MyDocs',
  'action.about': 'About MyDocs',
  'about.description': 'A word processor for Windows, macOS, Linux and the web: paginated editing with headers, footers, footnotes, tables, pictures, shapes, equations, a table of contents, comments and tracked changes. Opens and saves Word (.docx), OpenDocument (.odt), RTF, HTML, Markdown, text and EPUB; reads Excel, PowerPoint and CSV files; its own format is .mdoc.',
  'start.tagline': 'Write, lay out and share documents — Word, Pages and more in one place',
  'start.tipNew': 'A new empty document (Ctrl+N)',
  'start.tipOpen': 'Open Word, OpenDocument, RTF, HTML, Markdown, text, Excel, PowerPoint or CSV files (Ctrl+O)',
  'start.tipSettings': 'Document, file and appearance settings',
  'start.loadingTemplates': 'Loading templates…',
  'doc.untitled': 'Untitled',

  // menus
  'menu.insert': 'Insert', 'menu.format': 'Format', 'menu.table': 'Table', 'menu.review': 'Review', 'menu.view': 'View', 'menu.layout': 'Layout',
  'submenu.close': 'Close', 'submenu.export': 'Export as', 'submenu.fields': 'Field', 'submenu.font': 'Font', 'submenu.headerFooter': 'Header and footer',
  'submenu.lists': 'Lists', 'submenu.page': 'Page setup', 'submenu.paragraph': 'Paragraph', 'submenu.styles': 'Paragraph style', 'submenu.zoom': 'Zoom',
  'submenu.case': 'Change case', 'submenu.margins': 'Margins', 'submenu.paper': 'Paper size', 'submenu.orientation': 'Orientation', 'submenu.columns': 'Columns',
  'submenu.rows': 'Rows and columns', 'submenu.cells': 'Cells', 'submenu.changes': 'Tracked changes', 'submenu.comments': 'Comments', 'submenu.view': 'View',
  'submenu.symbols': 'Symbol', 'submenu.notes': 'Notes', 'submenu.links': 'Links',

  // commands — file
  'cmd.new': 'New document', 'cmd.newFromTemplate': 'New from template', 'cmd.open': 'Open…', 'cmd.openRecent': 'Recent documents', 'cmd.pasteNew': 'New from clipboard',
  'cmd.save': 'Save', 'cmd.saveAs': 'Save as…', 'cmd.saveAll': 'Save all', 'cmd.print': 'Print…', 'cmd.closeTab': 'Close document', 'cmd.closeAll': 'Close all', 'cmd.exit': 'Exit',
  'cmd.exportDocx': 'Word document (.docx)…', 'cmd.exportDotx': 'Word template (.dotx)…', 'cmd.exportOdt': 'OpenDocument text (.odt)…', 'cmd.exportRtf': 'Rich text (.rtf)…',
  'cmd.exportHtml': 'Web page (.html)…', 'cmd.exportMd': 'Markdown (.md)…', 'cmd.exportTxt': 'Plain text (.txt)…', 'cmd.exportEpub': 'E-book (.epub)…', 'cmd.exportPdf': 'PDF…',
  'cmd.docProps': 'Document properties…', 'cmd.home': 'Start page', 'cmd.settings': 'Settings…',
  // edit
  'cmd.undo': 'Undo', 'cmd.redo': 'Redo', 'cmd.cut': 'Cut', 'cmd.copy': 'Copy', 'cmd.paste': 'Paste', 'cmd.pasteText': 'Paste as plain text', 'cmd.selectAll': 'Select all',
  'cmd.find': 'Find', 'cmd.replace': 'Find and replace', 'cmd.findNext': 'Find next', 'cmd.findPrev': 'Find previous', 'cmd.goToPage': 'Go to page…', 'cmd.formatPainter': 'Format painter',
  // insert
  'cmd.picture': 'Picture…', 'cmd.insertTable': 'Table…', 'cmd.shapes': 'Shape', 'cmd.textBox': 'Text box', 'cmd.link': 'Link…', 'cmd.unlink': 'Remove link', 'cmd.bookmark': 'Bookmark…',
  'cmd.crossRef': 'Cross-reference…', 'cmd.equation': 'Equation…', 'cmd.editEquation': 'Edit equation…', 'cmd.symbol': 'Symbol', 'cmd.hrule': 'Horizontal line', 'cmd.pageBreak': 'Page break',
  'cmd.footnote': 'Footnote', 'cmd.endnote': 'Endnote', 'cmd.toc': 'Table of contents', 'cmd.updateToc': 'Update table of contents', 'cmd.comment': 'Comment',
  'cmd.editHeader': 'Edit header', 'cmd.editFooter': 'Edit footer', 'cmd.closeHeader': 'Close header and footer', 'cmd.pageNumber': 'Page number', 'cmd.pageNumberTotal': 'Page X of Y',
  // format
  'cmd.bold': 'Bold', 'cmd.italic': 'Italic', 'cmd.underline': 'Underline', 'cmd.strike': 'Strikethrough', 'cmd.superscript': 'Superscript', 'cmd.subscript': 'Subscript',
  'cmd.smallCaps': 'Small caps', 'cmd.allCaps': 'All caps', 'cmd.textColor': 'Text colour', 'cmd.highlight': 'Highlight', 'cmd.clearFormat': 'Clear formatting',
  'cmd.fontGrow': 'Larger text', 'cmd.fontShrink': 'Smaller text', 'cmd.alignLeft': 'Align left', 'cmd.alignCenter': 'Centre', 'cmd.alignRight': 'Align right', 'cmd.alignJustify': 'Justify',
  'cmd.lineSpacing': 'Line spacing', 'cmd.indent': 'Increase indent', 'cmd.outdent': 'Decrease indent', 'cmd.bullets': 'Bulleted list', 'cmd.numbering': 'Numbered list', 'cmd.checklist': 'Checklist',
  // table
  'cmd.rowAbove': 'Insert row above', 'cmd.rowBelow': 'Insert row below', 'cmd.colLeft': 'Insert column left', 'cmd.colRight': 'Insert column right',
  'cmd.deleteRow': 'Delete row', 'cmd.deleteCol': 'Delete column', 'cmd.deleteTable': 'Delete table', 'cmd.mergeRight': 'Merge with the cell on the right', 'cmd.mergeDown': 'Merge with the cell below',
  'cmd.splitCell': 'Split cell…', 'cmd.sortAsc': 'Sort rows A → Z', 'cmd.sortDesc': 'Sort rows Z → A', 'cmd.textToTable': 'Convert text to table',
  // review
  'cmd.trackChanges': 'Track changes', 'cmd.acceptChange': 'Accept change', 'cmd.rejectChange': 'Reject change', 'cmd.acceptAll': 'Accept all changes', 'cmd.rejectAll': 'Reject all changes',
  'cmd.nextChange': 'Next change', 'cmd.prevChange': 'Previous change', 'cmd.deleteComments': 'Delete all comments', 'cmd.wordCount': 'Word count…', 'cmd.spellcheck': 'Check spelling',
  // view
  'cmd.viewPrint': 'Page view', 'cmd.viewWeb': 'Web view', 'cmd.focusMode': 'Focus mode', 'cmd.showRuler': 'Ruler', 'cmd.showMarks': 'Formatting marks', 'cmd.leftPanel': 'Navigator',
  'cmd.rightPanel': 'Inspector', 'cmd.statusBar': 'Status bar', 'cmd.zoomIn': 'Zoom in', 'cmd.zoomOut': 'Zoom out', 'cmd.zoom100': 'Actual size', 'cmd.fitWidth': 'Fit page width', 'cmd.fitPage': 'Whole page',
  'cmd.theme': 'Theme', 'cmd.themeMenu': 'Theme', 'cmd.language': 'Language', 'cmd.userGuide': 'User guide', 'cmd.shortcuts': 'Keyboard shortcuts', 'cmd.about': 'About MyDocs',

  // paragraph styles
  'style.p': 'Body text', 'style.title': 'Title', 'style.subtitle': 'Subtitle', 'style.h1': 'Heading 1', 'style.h2': 'Heading 2', 'style.h3': 'Heading 3', 'style.h4': 'Heading 4',
  'style.h5': 'Heading 5', 'style.h6': 'Heading 6', 'style.quote': 'Quote', 'style.intense': 'Intense quote', 'style.code': 'Code', 'style.caption': 'Caption', 'style.nospacing': 'No spacing',
  // shapes
  'shape.rect': 'Rectangle', 'shape.roundrect': 'Rounded rectangle', 'shape.ellipse': 'Ellipse', 'shape.triangle': 'Triangle', 'shape.diamond': 'Diamond', 'shape.arrow': 'Arrow',
  'shape.star': 'Star', 'shape.callout': 'Callout', 'shape.line': 'Line', 'shape.textbox': 'Text box', 'shape.textboxText': 'Text',
  // fields
  'field.page': 'Page number', 'field.pages': 'Number of pages', 'field.date': 'Date', 'field.time': 'Time', 'field.title': 'Document title', 'field.author': 'Author', 'field.filename': 'File name',
  'field.unit': 'Unit',
  // case
  'case.upper': 'UPPER CASE', 'case.lower': 'lower case', 'case.title': 'Title Case', 'case.sentence': 'Sentence case', 'case.toggle': 'tOGGLE cASE',
  // formats
  'format.mdoc': 'MyDocs document (.mdoc)', 'format.docx': 'Word document (.docx)', 'format.dotx': 'Word template (.dotx)', 'format.odt': 'OpenDocument text (.odt)', 'format.rtf': 'Rich text (.rtf)',
  'format.html': 'Web page (.html)', 'format.md': 'Markdown (.md)', 'format.txt': 'Plain text (.txt)', 'format.epub': 'E-book (.epub)', 'format.pdf': 'PDF (.pdf)',
  'filter.documents': 'All documents', 'filter.pictures': 'Pictures', 'filter.mdoc': 'MyDocs documents', 'filter.word': 'Word documents', 'filter.sheets': 'Spreadsheets', 'filter.slides': 'Presentations', 'filter.all': 'All files',
  // margins and paper
  'margins.choose': 'Choose a preset…', 'margins.normal': 'Normal (2.54 cm)', 'margins.narrow': 'Narrow (1.27 cm)', 'margins.moderate': 'Moderate', 'margins.wide': 'Wide', 'margins.mirrored': 'Binding (wider left)',
  'paper.a4': 'A4 (210 × 297 mm)', 'paper.a5': 'A5 (148 × 210 mm)', 'paper.a3': 'A3 (297 × 420 mm)', 'paper.b5': 'B5 (176 × 250 mm)', 'paper.b4': 'B4 (250 × 353 mm)',
  'paper.letter': 'Letter (8.5 × 11 in)', 'paper.legal': 'Legal (8.5 × 14 in)', 'paper.executive': 'Executive (7.25 × 10.5 in)', 'paper.tabloid': 'Tabloid (11 × 17 in)', 'paper.custom': 'Custom size',
  'layout.portrait': 'Portrait', 'layout.landscape': 'Landscape',
  'part.header': 'Header', 'part.footer': 'Footer', 'part.firstHeader': 'First page header', 'part.firstFooter': 'First page footer',
  // lists, tables, wrapping
  'list.none': 'None', 'list.bullet': 'Bullets', 'list.number': 'Numbers', 'list.check': 'Checklist',
  'listFormat.disc': '● Filled circle', 'listFormat.circle': '○ Hollow circle', 'listFormat.square': '■ Square', 'listFormat.decimal': '1. 2. 3.', 'listFormat.lower-alpha': 'a. b. c.',
  'listFormat.upper-alpha': 'A. B. C.', 'listFormat.lower-roman': 'i. ii. iii.', 'listFormat.upper-roman': 'I. II. III.', 'listFormat.decimal-leading-zero': '01. 02. 03.', 'listFormat.hangul': '가. 나. 다.',
  'tableStyle.plain': 'Plain', 'tableStyle.grid': 'Grid', 'tableStyle.striped': 'Striped rows', 'tableStyle.header': 'Header row', 'tableStyle.dark': 'Dark blue', 'tableStyle.colorful': 'Colourful', 'tableStyle.minimal': 'Minimal',
  'borders.grid': 'All borders', 'borders.horizontal': 'Horizontal lines', 'borders.outer': 'Outside border', 'borders.none': 'No borders',
  'border.none': 'None', 'border.thin': 'Thin line', 'border.thick': 'Thick line', 'border.double': 'Double line', 'border.dashed': 'Dashed line',
  'valign.top': 'Top', 'valign.middle': 'Middle', 'valign.bottom': 'Bottom',
  'wrap.inline': 'In line with text', 'wrap.left': 'Float left, text wraps', 'wrap.right': 'Float right, text wraps',
  // colours and fonts
  'color.none': 'None', 'color.automatic': 'Automatic (black)', 'color.custom': 'Custom colour…', 'font.default': 'Document font',

  // dialogs and forms
  'form.rows': 'Rows', 'form.cols': 'Columns', 'form.headerRow': 'First row is a header', 'form.url': 'Address (URL)', 'form.linkText': 'Text to show', 'form.target': 'Bookmark',
  'form.bookmarkName': 'Bookmark name', 'form.bookmarkNote': 'A bookmark marks this place; links and cross-references can lead to it.', 'form.comment': 'Comment', 'form.page': 'Page',
  'form.tex': 'Equation (LaTeX)', 'form.texNote': 'Write the equation in LaTeX, e.g. \\frac{a}{b}, x^2, \\sqrt{x}, \\sum_{i=1}^{n}. Word files keep it as an equation.',
  'confirm.unsaved': 'Save the changes to "{name}"?', 'confirm.unsavedDetail': 'If you do not save, your changes will be lost.', 'confirm.closeTitle': 'Close document', 'confirm.dontSave': 'Do not save',
  'error.message': 'Something went wrong.',

  // notices
  'notice.opening': 'Opening {name}…', 'notice.saving': 'Saving {name}…', 'notice.savedLossy': 'Saved {name}. This format cannot keep everything (comments, tracked changes or layout may be simplified).',
  'notice.convertedOnSave': '{name} was opened from a format MyDocs cannot write back; it is saved as a .mdoc document.',
  'notice.badPicture': 'This picture could not be read.', 'notice.noBookmarks': 'The document has no bookmarks yet.', 'notice.noChanges': 'There are no tracked changes.',
  'notice.noToc': 'The document has no table of contents.', 'notice.noteInBody': 'Place the cursor in the body text to add a note.', 'notice.painter': 'Format painter: select the text to format (Esc to stop).',
  'notice.pasteKeys': 'Use Ctrl+V to paste (the browser does not let the page read the clipboard).', 'notice.selectForComment': 'Select the text to comment on first.',
  'notice.trackOn': 'Track changes is on.', 'notice.trackOff': 'Track changes is off.',
  // find
  'find.placeholder': 'Find in the document', 'find.replacePlaceholder': 'Replace with', 'find.case': 'Match case', 'find.word': 'Whole words', 'find.regex': 'Regular expression',
  'find.count': '{i} of {n}', 'find.none': 'No matches', 'find.replaceOne': 'Replace', 'find.replaceAll': 'Replace all', 'find.replaced': 'Replaced {n}',
  // navigator
  'panel.navigator': 'Navigator', 'panel.inspector': 'Inspector', 'panel.formatbar': 'Format bar', 'panel.layout': 'Page setup',
  'nav.outline': 'Outline', 'nav.pages': 'Pages', 'nav.find': 'Find and replace', 'nav.noHeadings': 'No headings yet. Use the Heading styles to build an outline.',
  'toc.title': 'Contents', 'toc.empty': 'Add headings (Heading 1 – 3) and update the table of contents.',
  // status bar and tips
  'status.words': '{n} words', 'status.page': 'Page {n} of {total}', 'status.editingPart': 'Editing: {part}', 'status.trackOn': 'Tracking', 'status.trackOff': 'Not tracking', 'status.spellOn': 'Spelling', 'status.spellOff': 'No spelling',
  'tip.foldPanel': 'Fold the panel', 'tip.font': 'Font', 'tip.format': 'File format', 'tip.paragraphStyle': 'Paragraph style', 'tip.tableGrid': 'Pick the table size',
  'tip.zoom': 'Zoom (%)', 'tip.textColor': 'Text colours', 'tip.highlight': 'Highlight colours', 'tip.fontSize': 'Font size (pt)',
  'drop.hint': 'Drop files to open them, or pictures to put them in the text',
  // ruler
  'ruler.marginLeft': 'Left margin', 'ruler.marginRight': 'Right margin', 'ruler.firstIndent': 'First-line indent', 'ruler.leftIndent': 'Left indent', 'ruler.rightIndent': 'Right indent',

  // inspector
  'insp.tab.format': 'Format', 'insp.tab.layout': 'Layout', 'insp.tab.document': 'Document', 'insp.tab.review': 'Review',
  'insp.placeCaret': 'Place the cursor in the text to format it.',
  'insp.style': 'Style', 'insp.paragraphStyle': 'Paragraph style', 'insp.font': 'Font', 'insp.fontFamily': 'Typeface', 'insp.fontSize': 'Size', 'insp.color': 'Colour', 'insp.highlight': 'Highlight',
  'insp.spacing': 'Character spacing', 'insp.paragraph': 'Paragraph', 'insp.align': 'Alignment', 'insp.lineSpacing': 'Line spacing', 'insp.spaceBefore': 'Space before', 'insp.spaceAfter': 'Space after',
  'insp.indentLeft': 'Left indent', 'insp.indentRight': 'Right indent', 'insp.indentFirst': 'First line', 'insp.shading': 'Shading', 'insp.border': 'Border',
  'insp.breakBefore': 'Start on a new page', 'insp.rtl': 'Right to left',
  'insp.list': 'List', 'insp.listKind': 'Kind', 'insp.listFormat': 'Format', 'insp.listStart': 'Start at',
  'insp.table': 'Table', 'insp.tableStyle': 'Style', 'insp.borders': 'Borders', 'insp.tableAlign': 'Position', 'insp.headerRows': 'Header rows', 'insp.cellShading': 'Cell colour', 'insp.cellAlign': 'Cell alignment',
  'insp.caption': 'Caption', 'insp.picture': 'Picture', 'insp.width': 'Width', 'insp.height': 'Height', 'insp.wrap': 'Text wrap', 'insp.alt': 'Alternative text',
  'insp.naturalSize': 'Original size', 'insp.replacePicture': 'Replace picture…', 'insp.deleteObject': 'Delete',
  'insp.shape': 'Shape', 'insp.shapeKind': 'Kind', 'insp.fill': 'Fill', 'insp.stroke': 'Line', 'insp.strokeWidth': 'Line weight', 'insp.shapeText': 'Text', 'insp.equation': 'Equation',
  'insp.paper': 'Paper', 'insp.paperSize': 'Size', 'insp.orientation': 'Orientation', 'insp.margins': 'Margins', 'insp.marginPreset': 'Preset',
  'insp.marginTop': 'Top', 'insp.marginBottom': 'Bottom', 'insp.marginLeft': 'Left', 'insp.marginRight': 'Right',
  'insp.columns': 'Columns', 'insp.columnCount': 'Number', 'insp.columnGap': 'Gap', 'insp.columnsNote': 'The editor shows one column; printing and the saved file use the columns.',
  'insp.headerFooter': 'Header and footer', 'insp.headerDistance': 'Header from edge', 'insp.footerDistance': 'Footer from edge', 'insp.differentFirst': 'Different first page', 'insp.startNumber': 'First page number',
  'insp.properties': 'Properties', 'insp.look': 'Look', 'insp.bodyFont': 'Body font', 'insp.bodySize': 'Body size', 'insp.pageColor': 'Page colour', 'insp.watermark': 'Watermark',
  'insp.watermarkHint': 'e.g. DRAFT', 'insp.pageBorder': 'Page border', 'insp.lineNumbers': 'Line numbers', 'insp.counts': 'Counts',
  'insp.trackChanges': 'Tracked changes', 'insp.author': 'Author name', 'insp.comments': 'Comments ({n})',
  'meta.title': 'Title', 'meta.author': 'Author', 'meta.subject': 'Subject', 'meta.keywords': 'Keywords', 'meta.description': 'Description', 'meta.language': 'Language',
  'meta.created': 'Created', 'meta.modified': 'Modified',
  // review
  'review.defaultAuthor': 'Author', 'review.resolve': 'Resolve', 'review.reopen': 'Reopen', 'review.delete': 'Delete comment', 'review.goTo': 'Show in the text',
  'review.replyHint': 'Reply…', 'review.noChanges': 'No tracked changes.', 'review.noComments': 'No comments.',
  // statistics
  'stats.pages': 'Pages', 'stats.words': 'Words', 'stats.characters': 'Characters', 'stats.charactersNoSpaces': 'Characters (no spaces)', 'stats.paragraphs': 'Paragraphs',
  'stats.sentences': 'Sentences', 'stats.headings': 'Headings', 'stats.tables': 'Tables', 'stats.images': 'Pictures', 'stats.reading': 'Reading time', 'stats.minutes': '{n} min',
  // templates
  'template.basic': 'Basic', 'template.letters': 'Letters', 'template.reports': 'Reports', 'template.business': 'Business', 'template.personal': 'Personal',
  'template.education': 'Education', 'template.print': 'Print',
  // settings window
  'settings.tab.document': 'New documents', 'settings.tab.files': 'Files', 'settings.tab.start': 'Start page',
  'settings.view': 'View at start', 'settings.zoom': 'Zoom', 'settings.smartQuotes': 'Smart quotes', 'settings.smartQuotesTip': 'Turns straight quotes into curly ones as you type',
  'settings.documentNote': 'What a new document starts with. Open documents keep their own page and font; change those in the inspector.',
  'settings.fontDefault': 'Default (Malgun Gothic / system)', 'settings.authorTip': 'Shown on comments and tracked changes, and stored as the author of new documents',
  'settings.saveFormat': 'Save new documents as', 'settings.saveFormatTip': '.mdoc keeps everything; the other formats may simplify comments, changes and layout',
  'settings.autosave': 'Auto save', 'settings.everyMinutes': 'Every {n} min',
  'settings.transition': 'Change to the editor', 'settings.transitionMs': 'Change duration',
  'transition.flip': 'Flip (card)', 'transition.flipUp': 'Flip up', 'transition.cube': 'Cube', 'transition.cubeUp': 'Cube up', 'transition.carousel': 'Carousel',
  'transition.door': 'Door', 'transition.swing': 'Swing', 'transition.page': 'Page turn', 'transition.fold': 'Fold', 'transition.zoom': 'Zoom through',
  'transition.tilt': 'Tilt back', 'transition.spin': 'Spin away', 'transition.slide': 'Slide', 'transition.random': 'Random', 'transition.none': 'None',
  'transition.flipTip': 'The window turns over sideways like a card', 'transition.flipUpTip': 'The window turns over from top to bottom',
  'transition.cubeTip': 'The two screens are faces of a cube that turns sideways', 'transition.cubeUpTip': 'The cube turns upwards',
  'transition.carouselTip': 'Both screens ride round a large wheel', 'transition.doorTip': 'The start page swings open like a door',
  'transition.swingTip': 'The start page swings down from its top edge', 'transition.pageTip': 'The start page is turned like a book page',
  'transition.foldTip': 'The start page folds down, the editor unfolds', 'transition.zoomTip': 'The start page flies past you, the editor rises from the depth',
  'transition.tiltTip': 'The start page tips back and drops away', 'transition.spinTip': 'The start page spins away into the distance',
  'transition.slideTip': 'The screens slide sideways with depth', 'transition.randomTip': 'Another kind each time', 'transition.noneTip': 'No movement: the editor appears at once',
  'transition.faceStart': 'Start', 'transition.faceEditor': 'Editor', 'transition.preview': 'Preview', 'transition.previewTip': 'Play the chosen screen change here',
  'settings.tab.transition': 'Screen change', 'start.transitionCard': 'Screen change',
  'settings.transitionEase': 'Speed curve', 'settings.transitionEaseTip': 'How the movement speeds up and slows down',
  'settings.transitionDepth': 'Depth', 'settings.transitionDepthTip': 'How near you stand to the turning screens (near: stronger 3D)',
  'settings.transitionBack': 'Also when going back', 'settings.transitionBackTip': 'Play the change the other way when Home returns to the start page',
  'settings.startShowTransition': 'Screen change card on the start page', 'settings.startShowTransitionTip': 'Choose and preview the screen change on the start page itself',
  'settings.transitionSpeed': 'Speed', 'settings.transitionSpeedTip': 'How fast the 3D screen change plays (the exact time can be set next to it)',
  'speed.verySlow': 'Very slow', 'speed.slow': 'Slow', 'speed.normal': 'Normal', 'speed.fast': 'Fast', 'speed.veryFast': 'Very fast',
  'ease.smooth': 'Smooth', 'ease.soft': 'Soft', 'ease.snappy': 'Snappy', 'ease.spring': 'Spring', 'ease.linear': 'Even',
  'depth.near': 'Near (strong)', 'depth.normal': 'Normal', 'depth.far': 'Far (gentle)',
  'unit.mm': 'Millimetres (mm)', 'unit.cm': 'Centimetres (cm)', 'unit.in': 'Inches (in)', 'unit.pt': 'Points (pt)',
  // keyboard shortcuts window
  'shortcut.editor': 'In the text', 'shortcut.tabCell': 'Next table cell (a new row at the end) / list level down', 'shortcut.tabCellBack': 'Previous table cell / list level up',
  'shortcut.lineBreak': 'Line break inside the paragraph', 'shortcut.wheel': 'Wheel', 'shortcut.zoom': 'Zoom the pages', 'shortcut.escape': 'Close the header, stop the format painter',
};
