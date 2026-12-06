# Gui: the selection, the 3D view, running the program's commands, and add-on commands and workbenches.
#
#   for o in Gui.Selection.getSelection(): print(o.Label)
#   Gui.activeView().viewIsometric();  Gui.SendMsgToActiveView('ViewFit')
#   Gui.runCommand('Std_ViewFitAll')            # or the program's own id: Gui.runCommand('view.fit')
#
# Add-on commands (an init script):
#   class Hello:
#       def GetResources(self): return {'MenuText': 'Hello', 'ToolTip': 'Says hello', 'Pixmap': 'bulb'}
#       def Activated(self): print('hello')
#   Gui.addCommand('My_Hello', Hello())
#   class MyBench(Gui.Workbench):
#       MenuText = 'My tools'
#       def Initialize(self): self.appendToolbar('Tools', ['My_Hello']); self.appendMenu('My tools', ['My_Hello'])
#   Gui.addWorkbench(MyBench())
import App
from _bridge import call

__all__ = ['Selection', 'ActiveDocument', 'activeView', 'SendMsgToActiveView', 'runCommand', 'doCommand', 'addCommand', 'listCommands',
           'addWorkbench', 'activateWorkbench', 'Workbench', 'updateGui', 'getDocument']


# ───────────────────────── selection

class SelectionObject:
    def __init__(self, obj, subs, points):
        self.Object = obj
        self.SubElementNames = tuple(subs)
        self.PickedPoints = tuple(points)

    ObjectName = property(lambda s: s.Object.Name)
    DocumentName = property(lambda s: s.Object.Document.Name)
    HasSubObjects = property(lambda s: bool(s.SubElementNames))
    TypeName = property(lambda s: s.Object.TypeId)

    @property
    def SubObjects(self):
        return tuple(call('gui.subShape', id=self.Object._doc, name=self.Object.Name, sub=s) for s in self.SubElementNames)

    def __repr__(self):
        return f"<SelectionObject {self.ObjectName} {list(self.SubElementNames)}>"


class _Selection:
    def getSelection(self, docName=None, resolve=1):
        seen = []
        for s in call('gui.selection'):
            o = App._object(s['doc'], s['obj'])
            if o not in seen:
                seen.append(o)
        return seen

    def getSelectionEx(self, docName=None, resolve=1):
        out = {}
        order = []
        for s in call('gui.selection'):
            key = (s['doc'], s['obj'])
            if key not in out:
                out[key] = ([], [])
                order.append(key)
            if s['sub']:
                out[key][0].append(s['sub'])
            if s['point'] is not None:
                out[key][1].append(s['point'])
        return [SelectionObject(App._object(*k), *out[k]) for k in order]

    def addSelection(self, *args):
        """addSelection(obj, sub='') or addSelection(docName, objName, sub='')."""
        if args and isinstance(args[0], App.DocumentObject):
            obj, sub = args[0], (args[1] if len(args) > 1 else '')
            call('gui.addSelection', id=obj._doc, name=obj.Name, sub=sub or '')
        else:
            doc = App.getDocument(args[0])
            call('gui.addSelection', id=doc._id, name=args[1], sub=(args[2] if len(args) > 2 else '') or '')

    def removeSelection(self, *args):
        if args and isinstance(args[0], App.DocumentObject):
            call('gui.removeSelection', name=args[0].Name, sub=args[1] if len(args) > 1 else None)
        else:
            call('gui.removeSelection', name=args[1], sub=args[2] if len(args) > 2 else None)

    def clearSelection(self, docName=None):
        call('gui.clearSelection')

    def isSelected(self, obj, sub=''):
        return any(s['obj'] == obj.Name and (not sub or s['sub'] == sub) for s in call('gui.selection'))

    def countObjectsOfType(self, type_name='', docName=None):
        return sum(1 for o in self.getSelection() if not type_name or o.TypeId == type_name)


Selection = _Selection()


# ───────────────────────── the 3D view

class View3D:
    def _v(self, action, **args):
        return call('gui.view', action=action, args=args)

    def viewIsometric(self):
        self._v('iso')

    viewAxonometric = viewIsometric
    viewAxometric = viewIsometric

    def viewDimetric(self):
        self._v('dimetric')

    def viewTrimetric(self):
        self._v('trimetric')

    def viewFront(self):
        self._v('front')

    def viewRear(self):
        self._v('back')

    def viewTop(self):
        self._v('top')

    def viewBottom(self):
        self._v('bottom')

    def viewRight(self):
        self._v('right')

    def viewLeft(self):
        self._v('left')

    def fitAll(self, factor=1.0):
        self._v('fit')

    def setCameraType(self, kind):
        self._v('camera', kind=str(kind))

    def getCameraType(self):
        return self._v('cameraType')

    def setAnimationEnabled(self, on):
        pass

    def saveImage(self, path, width=None, height=None, background='Current'):
        """Saves a picture of the 3D view (PNG; the extension decides)."""
        return self._v('saveImage', path=str(path), width=width, height=height, background=str(background))

    def redraw(self):
        self._v('redraw')


_view = View3D()


def activeView():
    return _view


class _GuiObject:
    def __init__(self, obj):
        self.Object = obj
        self.ViewObject = obj.ViewObject

    def __getattr__(self, k):
        return getattr(self.Object.ViewObject, k)

    def __setattr__(self, k, v):
        if k in ('Object', 'ViewObject'):
            object.__setattr__(self, k, v)
        else:
            setattr(self.Object.ViewObject, k, v)


class _GuiDocument:
    @property
    def ActiveView(self):
        return _view

    @property
    def Document(self):
        return App.ActiveDocument

    def getObject(self, name):
        o = App.ActiveDocument.getObject(name.Name if hasattr(name, 'Name') else name)
        return _GuiObject(o) if o else None

    def activeView(self):
        return _view


def getDocument(name=None):
    return _GuiDocument()


def __getattr__(name):
    if name == 'ActiveDocument':
        return _GuiDocument() if App.ActiveDocument else None
    raise AttributeError(f"module 'Gui' has no attribute '{name}'")


_MESSAGES = {'ViewFit': 'fit', 'ViewAxo': 'iso', 'ViewIsometric': 'iso', 'ViewTop': 'top', 'ViewBottom': 'bottom', 'ViewFront': 'front',
             'ViewRear': 'back', 'ViewRight': 'right', 'ViewLeft': 'left', 'ViewDimetric': 'dimetric', 'ViewTrimetric': 'trimetric'}


def SendMsgToActiveView(msg):
    """ViewFit, ViewAxo/ViewIsometric, ViewTop, ViewFront, ViewRight …; other messages run as commands (Std_…)."""
    if msg in _MESSAGES:
        return call('gui.view', action=_MESSAGES[msg], args={})
    if msg.startswith('Std_'):
        return runCommand(msg)
    raise ValueError(f'unknown view message {msg!r}')


def updateGui():
    call('gui.view', action='redraw', args={})


# ───────────────────────── commands

def runCommand(name, arg=0):
    """Runs a command: the program's id ('part.box', 'view.fit'), a Module_Command name ('Std_ViewFitAll', 'Part_Box') or a
    command added with addCommand (run here, in Python)."""
    key = str(name)
    if key.startswith('py.') and key[3:] in _commands:
        key = key[3:]
    if key in _commands:
        return _invoke(key)
    call('gui.runCommand', name=key)


def doCommand(code):
    """Runs a line of Python in the console's namespace."""
    import _runner
    exec(compile(code, '<command>', 'exec'), _runner.NS)


doCommandGui = doCommand


def listCommands():
    return call('gui.listCommands')


_commands = {}


def addCommand(name, command):
    """Adds a command made in Python: an object with GetResources() → {'MenuText', 'ToolTip', 'Pixmap'} and Activated()."""
    res = command.GetResources() if hasattr(command, 'GetResources') else {}
    _commands[name] = command
    call('gui.addCommand', spec={'name': str(name), 'menuText': str(res.get('MenuText', name)), 'toolTip': str(res.get('ToolTip', '')),
                                 'pixmap': str(res.get('Pixmap', '')), 'accel': str(res.get('Accel', ''))})


def _invoke(name):
    cmd = _commands.get(name)
    if cmd is None:
        raise NameError(f'no Python command {name!r}')
    if hasattr(cmd, 'IsActive') and cmd.IsActive() is False:
        return False
    cmd.Activated()
    return True


class Workbench:
    """Base class of add-on workbenches: set MenuText / ToolTip / Icon and fill Initialize() with appendToolbar / appendMenu."""
    MenuText = 'Workbench'
    ToolTip = ''
    Icon = ''

    def __init__(self):
        self._toolbars = []
        self._menus = []

    def appendToolbar(self, name, commands):
        self._toolbars.append({'name': str(name), 'items': [str(c) for c in commands]})

    def appendMenu(self, name, commands):
        path = name if isinstance(name, str) else '/'.join(name)
        self._menus.append({'name': path, 'items': [str(c) for c in commands]})

    def Initialize(self):
        pass

    def GetClassName(self):
        return 'Gui::PythonWorkbench'


_workbenches = {}


def addWorkbench(wb):
    if isinstance(wb, type):
        wb = wb()
    if not hasattr(wb, '_toolbars'):
        Workbench.__init__(wb)
    wb.Initialize()
    key = type(wb).__name__
    _workbenches[key] = wb
    call('gui.addWorkbench', spec={'name': key, 'menuText': str(getattr(wb, 'MenuText', key)), 'toolTip': str(getattr(wb, 'ToolTip', '')),
                                   'icon': str(getattr(wb, 'Icon', '')), 'toolbars': wb._toolbars, 'menus': wb._menus})
    return key


def activateWorkbench(name):
    call('gui.activateWorkbench', name=str(name))


def listWorkbenches():
    return dict(_workbenches)


def getMainWindow():
    return None
