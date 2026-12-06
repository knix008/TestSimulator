# Spreadsheet: sheets of cells whose values other objects' expressions read (=Sheet.width).
#
#   sheet = doc.addObject('Spreadsheet::Sheet', 'Sheet')
#   sheet.set('A1', 'Width');  sheet.set('B1', '25 mm');  sheet.setAlias('B1', 'width')
#   doc.recompute()
#   box.setExpression('Length', 'Sheet.width')
#   print(sheet.get('B1'), sheet.width)
import App
from _bridge import call

__all__ = ['Sheet']


class Sheet(App.DocumentObject):
    def set(self, cell, content):
        """Sets a cell's content: a number, text, '=formula' or a quantity text ('25 mm')."""
        if not isinstance(content, str):
            content = repr(float(content)) if isinstance(content, float) else str(content)
        call('sheet.set', id=self._doc, name=self._name, cell=str(cell), content=content)

    def get(self, cell):
        """A cell's value (after recompute; a cell name or an alias)."""
        return call('sheet.get', id=self._doc, name=self._name, cell=str(cell))

    def getContents(self, cell):
        return call('sheet.content', id=self._doc, name=self._name, cell=str(cell))

    def setAlias(self, cell, alias):
        call('sheet.setAlias', id=self._doc, name=self._name, cell=str(cell), alias=alias or '')

    def clear(self, cell):
        self.set(cell, '')


App.registerObjectClass('spreadsheet.sheet', Sheet)
