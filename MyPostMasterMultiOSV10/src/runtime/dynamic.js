// Postman dynamic variables ({{$guid}}, {{$randomInt}}, {{$randomFirstName}} …) with small built-in word lists
// (no faker dependency). Every call generates a new value.
// Pure ES module — Node 22 and the browser.

const rnd = (n) => Math.floor(Math.random() * n);
const int = (min, max) => min + rnd(max - min + 1);
const pick = (list) => list[rnd(list.length)];
const digits = (n) => Array.from({ length: n }, () => rnd(10)).join('');
const ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';
const HEXCH = '0123456789abcdef';
const chars = (set, n) => Array.from({ length: n }, () => set[rnd(set.length)]).join('');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const words = (list, n) => Array.from({ length: n }, () => pick(list)).join(' ');
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function uuid() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = rnd(256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ───────────────────────── word lists
const FIRST = ['James', 'Mary', 'John', 'Patricia', 'Robert', 'Jennifer', 'Michael', 'Linda', 'William', 'Elizabeth', 'David', 'Susan', 'Ethan', 'Olivia', 'Liam', 'Emma', 'Noah', 'Ava', 'Mason', 'Sophia', 'Lucas', 'Mia', 'Minjun', 'Seoyeon', 'Hiro', 'Yuki', 'Ahmed', 'Fatima', 'Carlos', 'Lucia'];
const LAST = ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee', 'Kim', 'Park', 'Tanaka', 'Schmidt', 'Rossi', 'Dubois', 'Kowalski', 'Nguyen', 'Silva', 'Cohen'];
const PREFIX = ['Mr.', 'Mrs.', 'Ms.', 'Miss', 'Dr.'];
const SUFFIX = ['Jr.', 'Sr.', 'I', 'II', 'III', 'IV', 'V', 'MD', 'DDS', 'PhD', 'DVM'];
const JOB_DESC = ['Lead', 'Senior', 'Direct', 'Corporate', 'Dynamic', 'Future', 'Product', 'National', 'Regional', 'District', 'Central', 'Global', 'Customer', 'Investor', 'Dynamic', 'International', 'Legacy', 'Forward', 'Internal', 'Human', 'Chief', 'Principal'];
const JOB_AREA = ['Solutions', 'Program', 'Brand', 'Security', 'Research', 'Marketing', 'Directives', 'Implementation', 'Integration', 'Functionality', 'Response', 'Paradigm', 'Tactics', 'Identity', 'Markets', 'Group', 'Division', 'Applications', 'Optimization', 'Operations', 'Infrastructure', 'Intranet', 'Communications', 'Web', 'Branding', 'Quality', 'Assurance', 'Mobility', 'Accounts', 'Data', 'Creative', 'Configuration', 'Accountability', 'Interactions', 'Factors', 'Usability', 'Metrics'];
const JOB_TYPE = ['Supervisor', 'Associate', 'Executive', 'Liaison', 'Officer', 'Manager', 'Engineer', 'Specialist', 'Director', 'Coordinator', 'Administrator', 'Architect', 'Analyst', 'Designer', 'Planner', 'Orchestrator', 'Technician', 'Developer', 'Producer', 'Consultant', 'Assistant', 'Facilitator', 'Agent', 'Representative', 'Strategist'];
const CITY_PRE = ['North', 'East', 'West', 'South', 'New', 'Lake', 'Port', 'Fort', 'Mount'];
const CITY_SUF = ['town', 'ton', 'land', 'ville', 'berg', 'burgh', 'borough', 'bury', 'view', 'port', 'mouth', 'stad', 'furt', 'chester', 'fort', 'haven', 'side', 'shire'];
const STREET_SUF = ['Street', 'Avenue', 'Road', 'Lane', 'Drive', 'Court', 'Place', 'Boulevard', 'Way', 'Terrace', 'Square', 'Parkway', 'Crescent', 'Loop'];
const COUNTRIES = [['United States', 'US', 'USA'], ['Canada', 'CA', 'CAN'], ['United Kingdom', 'GB', 'GBR'], ['Germany', 'DE', 'DEU'], ['France', 'FR', 'FRA'], ['Italy', 'IT', 'ITA'], ['Spain', 'ES', 'ESP'], ['Japan', 'JP', 'JPN'], ['South Korea', 'KR', 'KOR'], ['China', 'CN', 'CHN'], ['India', 'IN', 'IND'], ['Brazil', 'BR', 'BRA'], ['Mexico', 'MX', 'MEX'], ['Australia', 'AU', 'AUS'], ['Netherlands', 'NL', 'NLD'], ['Sweden', 'SE', 'SWE'], ['Norway', 'NO', 'NOR'], ['Poland', 'PL', 'POL'], ['Egypt', 'EG', 'EGY'], ['Kenya', 'KE', 'KEN'], ['Argentina', 'AR', 'ARG'], ['Switzerland', 'CH', 'CHE']];
const STATES = [['Alabama', 'AL'], ['Alaska', 'AK'], ['Arizona', 'AZ'], ['California', 'CA'], ['Colorado', 'CO'], ['Florida', 'FL'], ['Georgia', 'GA'], ['Illinois', 'IL'], ['Massachusetts', 'MA'], ['Michigan', 'MI'], ['New York', 'NY'], ['Ohio', 'OH'], ['Oregon', 'OR'], ['Texas', 'TX'], ['Utah', 'UT'], ['Washington', 'WA']];
const TIMEZONES = ['Europe/London', 'Europe/Berlin', 'Europe/Paris', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Asia/Seoul', 'Asia/Tokyo', 'Asia/Kolkata', 'Asia/Shanghai', 'Australia/Sydney', 'Africa/Cairo', 'America/Sao_Paulo', 'UTC'];
const LOCALES = ['af', 'ar', 'az', 'cz', 'de', 'de_AT', 'de_CH', 'el', 'en', 'en_AU', 'en_CA', 'en_GB', 'en_IE', 'en_IND', 'en_US', 'es', 'es_MX', 'fa', 'fi', 'fr', 'fr_CA', 'ge', 'id_ID', 'it', 'ja', 'ko', 'nb_NO', 'nl', 'pl', 'pt_BR', 'pt_PT', 'ro', 'ru', 'sk', 'sv', 'tr', 'uk', 'vi', 'zh_CN', 'zh_TW'];
const COLORS = ['red', 'green', 'blue', 'yellow', 'purple', 'orange', 'pink', 'black', 'white', 'gray', 'cyan', 'magenta', 'lime', 'maroon', 'navy', 'olive', 'teal', 'silver', 'gold', 'indigo', 'violet', 'turquoise', 'orchid', 'salmon', 'tan', 'plum', 'sky blue', 'mint green', 'azure', 'lavender'];
const ABBR = ['ADP', 'AGP', 'AI', 'API', 'ASCII', 'CLI', 'COM', 'CSS', 'DNS', 'EXE', 'FTP', 'GB', 'HDD', 'HEX', 'HTTP', 'IB', 'IP', 'JBOD', 'JSON', 'OCR', 'PCI', 'PNG', 'RAM', 'RSS', 'SAS', 'SCSI', 'SDD', 'SMS', 'SMTP', 'SQL', 'SSD', 'SSL', 'TCP', 'THX', 'TLS', 'UDP', 'USB', 'UTF8', 'VGA', 'XML', 'XSS'];
const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
  'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
];
const DOMAIN_SUF = ['com', 'net', 'org', 'io', 'info', 'biz', 'name', 'co', 'dev', 'app', 'tv', 'me'];
const FREE_MAIL = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'proton.me'];
const BANK_ACC_NAME = ['Checking Account', 'Savings Account', 'Money Market Account', 'Investment Account', 'Home Loan Account', 'Credit Card Account', 'Auto Loan Account', 'Personal Loan Account'];
const TX_TYPE = ['deposit', 'withdrawal', 'payment', 'invoice'];
const CURRENCIES = [['USD', 'US Dollar', '$'], ['EUR', 'Euro', '€'], ['GBP', 'Pound Sterling', '£'], ['JPY', 'Yen', '¥'], ['KRW', 'Won', '₩'], ['CNY', 'Yuan Renminbi', '¥'], ['INR', 'Indian Rupee', '₹'], ['CHF', 'Swiss Franc', 'CHF'], ['CAD', 'Canadian Dollar', '$'], ['AUD', 'Australian Dollar', '$'], ['BRL', 'Brazilian Real', 'R$'], ['RUB', 'Russian Ruble', '₽'], ['SEK', 'Swedish Krona', 'kr'], ['MXN', 'Mexican Peso', '$'], ['TRY', 'Turkish Lira', '₺']];
const COMPANY_SUF = ['Inc', 'and Sons', 'LLC', 'Group', 'Ltd', 'GmbH', 'Corp'];
const BS_ADJ = ['clicks-and-mortar', 'value-added', 'vertical', 'proactive', 'robust', 'revolutionary', 'scalable', 'leading-edge', 'innovative', 'intuitive', 'strategic', 'e-business', 'mission-critical', 'sticky', 'one-to-one', '24/7', 'end-to-end', 'global', 'B2B', 'B2C', 'granular', 'frictionless', 'virtual', 'viral', 'dynamic', 'best-of-breed', 'killer', 'magnetic', 'bleeding-edge', 'web-enabled', 'interactive', 'dot-com', 'distributed', 'seamless', 'extensible', 'turn-key', 'world-class', 'open-source', 'cross-platform', 'synergistic', 'real-time', 'efficient', 'wireless', 'transparent', 'next-generation', 'cutting-edge', 'visionary', 'compelling', 'holistic', 'rich'];
const BS_BUZZ = ['synergize', 'strategize', 'empower', 'whiteboard', 'leverage', 'utilize', 'architect', 'enable', 'incubate', 'integrate', 'productize', 'redefine', 'syndicate', 'facilitate', 'iterate', 'harness', 'implement', 'reinvent', 'transform', 'orchestrate', 'streamline', 'optimize', 'monetize', 'disintermediate', 'benchmark', 'unleash', 'aggregate', 'innovate', 'deploy', 'visualize', 'scale', 'engage', 'embrace', 'expedite', 'grow', 'evolve', 'target', 'brand', 'mesh', 'drive', 'extend', 'seize', 'repurpose', 'matrix', 'generate', 'exploit', 'envisioneer', 'cultivate', 'e-enable', 'maximize'];
const BS_NOUN = ['synergies', 'web-readiness', 'paradigms', 'markets', 'partnerships', 'infrastructures', 'platforms', 'initiatives', 'channels', 'eyeballs', 'communities', 'ROI', 'solutions', 'action-items', 'portals', 'niches', 'technologies', 'content', 'supply-chains', 'convergence', 'relationships', 'architectures', 'interfaces', 'e-markets', 'e-commerce', 'systems', 'bandwidth', 'models', 'mindshare', 'deliverables', 'users', 'schemas', 'networks', 'applications', 'metrics', 'e-business', 'functionalities', 'experiences', 'web services', 'methodologies', 'blockchains', 'lifetime value'];
const CP_ADJ = ['Adaptive', 'Advanced', 'Ameliorated', 'Assimilated', 'Automated', 'Balanced', 'Business-focused', 'Centralized', 'Cloned', 'Compatible', 'Configurable', 'Cross-group', 'Customer-focused', 'Decentralized', 'Devolved', 'Digitized', 'Distributed', 'Enhanced', 'Ergonomic', 'Exclusive', 'Expanded', 'Extended', 'Face to face', 'Focused', 'Fully-configurable', 'Fundamental', 'Horizontal', 'Implemented', 'Innovative', 'Integrated', 'Intuitive', 'Inverse', 'Managed', 'Monitored', 'Multi-layered', 'Networked', 'Open-architected', 'Optimized', 'Organic', 'Persistent', 'Polarised', 'Proactive', 'Profound', 'Programmable', 'Progressive', 'Quality-focused', 'Reactive', 'Realigned', 'Reduced', 'Robust', 'Seamless', 'Secured', 'Self-enabling', 'Sharable', 'Streamlined', 'Switchable', 'Synchronised', 'Synergistic', 'Total', 'Triple-buffered', 'Universal', 'Upgradable', 'User-centric', 'Versatile', 'Virtual', 'Visionary'];
const CP_DESC = ['24 hour', '24/7', '3rd generation', '4th generation', '5th generation', '6th generation', 'actuating', 'analyzing', 'asymmetric', 'asynchronous', 'attitude-oriented', 'background', 'bandwidth-monitored', 'bi-directional', 'bifurcated', 'bottom-line', 'clear-thinking', 'client-driven', 'client-server', 'coherent', 'cohesive', 'composite', 'content-based', 'context-sensitive', 'contextually-based', 'dedicated', 'demand-driven', 'didactic', 'directional', 'discrete', 'dynamic', 'eco-centric', 'empowering', 'encompassing', 'executive', 'explicit', 'exuding', 'fault-tolerant', 'foreground', 'fresh-thinking', 'full-range', 'global', 'heuristic', 'high-level', 'holistic', 'homogeneous', 'human-resource', 'hybrid', 'impactful', 'incremental', 'intangible', 'interactive', 'intermediate', 'leading edge', 'local', 'logistical', 'maximized', 'methodical', 'mission-critical', 'mobile', 'modular', 'motivating', 'multimedia', 'multi-state', 'multi-tasking', 'national', 'neutral', 'next generation', 'non-volatile', 'object-oriented', 'optimal', 'optimizing', 'radical', 'real-time', 'reciprocal', 'regional', 'responsive', 'scalable', 'secondary', 'solution-oriented', 'stable', 'static', 'system-worthy', 'systematic', 'systemic', 'tangible', 'tertiary', 'transitional', 'uniform', 'upward-trending', 'user-facing', 'value-added', 'web-enabled', 'well-modulated', 'zero administration', 'zero defect', 'zero tolerance'];
const CP_NOUN = ['ability', 'access', 'adapter', 'algorithm', 'alliance', 'analyzer', 'application', 'approach', 'architecture', 'archive', 'artificial intelligence', 'array', 'attitude', 'benchmark', 'budgetary management', 'capability', 'capacity', 'challenge', 'circuit', 'collaboration', 'complexity', 'concept', 'conglomeration', 'contingency', 'core', 'customer loyalty', 'database', 'data-warehouse', 'definition', 'emulation', 'encoding', 'encryption', 'extranet', 'firmware', 'flexibility', 'focus group', 'forecast', 'frame', 'framework', 'function', 'functionalities', 'Graphic Interface', 'groupware', 'Graphical User Interface', 'hardware', 'help-desk', 'hierarchy', 'hub', 'implementation', 'info-mediaries', 'infrastructure', 'initiative', 'installation', 'instruction set', 'interface', 'internet solution', 'intranet', 'knowledge user', 'knowledge base', 'local area network', 'leverage', 'matrices', 'matrix', 'methodology', 'middleware', 'migration', 'model', 'moderator', 'monitoring', 'moratorium', 'neural-net', 'open architecture', 'open system', 'orchestration', 'paradigm', 'parallelism', 'policy', 'portal', 'pricing structure', 'process improvement', 'product', 'productivity', 'project', 'projection', 'protocol', 'secured line', 'service-desk', 'software', 'solution', 'standardization', 'strategy', 'structure', 'success', 'superstructure', 'support', 'synergy', 'system engine', 'task-force', 'throughput', 'time-frame', 'toolset', 'utilisation', 'website', 'workforce'];
const DB_COLUMN = ['id', 'title', 'name', 'email', 'phone', 'token', 'group', 'category', 'password', 'comment', 'avatar', 'status', 'createdAt', 'updatedAt'];
const DB_TYPE = ['int', 'varchar', 'text', 'date', 'datetime', 'tinyint', 'time', 'timestamp', 'smallint', 'mediumint', 'bigint', 'decimal', 'float', 'double', 'real', 'bit', 'boolean', 'serial', 'blob', 'binary', 'enum', 'set', 'geometry', 'point'];
const DB_COLLATION = ['utf8_unicode_ci', 'utf8_general_ci', 'utf8_bin', 'ascii_bin', 'ascii_general_ci', 'cp1250_bin', 'cp1250_general_ci', 'utf8mb4_unicode_ci', 'utf8mb4_0900_ai_ci'];
const DB_ENGINE = ['InnoDB', 'MyISAM', 'MEMORY', 'CSV', 'BLACKHOLE', 'ARCHIVE'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOMAIN_WORDS = ['jaylen', 'kristy', 'gillian', 'adam', 'zack', 'acme', 'globex', 'initech', 'umbrella', 'hooli', 'stark', 'wayne', 'cyberdyne', 'soylent', 'vandelay', 'contoso', 'fabrikam', 'tailspin', 'northwind', 'wingtip'];
const MIME = [['application/json', 'json'], ['application/pdf', 'pdf'], ['application/xml', 'xml'], ['application/zip', 'zip'], ['application/octet-stream', 'bin'], ['application/javascript', 'js'], ['text/plain', 'txt'], ['text/html', 'html'], ['text/css', 'css'], ['text/csv', 'csv'], ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/svg+xml', 'svg'], ['image/webp', 'webp'], ['audio/mpeg', 'mp3'], ['audio/wav', 'wav'], ['audio/ogg', 'ogg'], ['video/mp4', 'mp4'], ['video/webm', 'webm'], ['font/woff2', 'woff2'], ['model/gltf+json', 'gltf']];
const COMMON_MIME = [['application/pdf', 'pdf'], ['audio/mpeg', 'mp3'], ['audio/wav', 'wav'], ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['video/mp4', 'mp4'], ['video/mpeg', 'mpeg'], ['text/html', 'html']];
const FILE_TYPES = ['application', 'audio', 'font', 'image', 'message', 'model', 'multipart', 'text', 'video'];
const DIRS = ['/usr/bin', '/usr/local/lib', '/etc/defaults', '/var/log', '/home/user/dir', '/opt/app', '/srv/www', '/tmp/cache', '/Library/Application Support', '/mnt/data', '/boot', '/lib', '/net', '/private/var'];
const DEPARTMENTS = ['Books', 'Movies', 'Music', 'Games', 'Electronics', 'Computers', 'Home', 'Garden', 'Tools', 'Grocery', 'Health', 'Beauty', 'Toys', 'Kids', 'Baby', 'Clothing', 'Shoes', 'Jewelery', 'Sports', 'Outdoors', 'Automotive', 'Industrial'];
const PRODUCT_ADJ = ['Small', 'Ergonomic', 'Rustic', 'Intelligent', 'Gorgeous', 'Incredible', 'Fantastic', 'Practical', 'Sleek', 'Awesome', 'Generic', 'Handcrafted', 'Handmade', 'Licensed', 'Refined', 'Unbranded', 'Tasty'];
const PRODUCT_MAT = ['Steel', 'Wooden', 'Concrete', 'Plastic', 'Cotton', 'Granite', 'Rubber', 'Metal', 'Soft', 'Fresh', 'Frozen', 'Bronze', 'Wool'];
const PRODUCTS = ['Chair', 'Car', 'Computer', 'Keyboard', 'Mouse', 'Bike', 'Ball', 'Gloves', 'Pants', 'Shirt', 'Table', 'Shoes', 'Hat', 'Towels', 'Soap', 'Tuna', 'Chicken', 'Fish', 'Cheese', 'Bacon', 'Pizza', 'Salad', 'Sausages', 'Chips'];
const NOUNS = ['driver', 'protocol', 'bandwidth', 'panel', 'microchip', 'program', 'port', 'card', 'array', 'interface', 'system', 'sensor', 'firewall', 'hard drive', 'pixel', 'alarm', 'feed', 'monitor', 'application', 'transmitter', 'bus', 'circuit', 'capacitor', 'matrix'];
const VERBS = ['back up', 'bypass', 'hack', 'override', 'compress', 'copy', 'navigate', 'index', 'connect', 'generate', 'quantify', 'calculate', 'synthesize', 'input', 'transmit', 'program', 'reboot', 'parse'];
const ING_VERBS = ['backing up', 'bypassing', 'hacking', 'overriding', 'compressing', 'copying', 'navigating', 'indexing', 'connecting', 'generating', 'quantifying', 'calculating', 'synthesizing', 'transmitting', 'programming', 'parsing'];
const ADJECTIVES = ['auxiliary', 'primary', 'back-end', 'digital', 'open-source', 'virtual', 'cross-platform', 'redundant', 'online', 'haptic', 'multi-byte', 'bluetooth', 'wireless', '1080p', 'neural', 'optical', 'solid state', 'mobile'];
const LOREM = ['lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur', 'adipiscing', 'elit', 'sed', 'do', 'eiusmod', 'tempor', 'incididunt', 'ut', 'labore', 'et', 'dolore', 'magna', 'aliqua', 'enim', 'ad', 'minim', 'veniam', 'quis', 'nostrud', 'exercitation', 'ullamco', 'laboris', 'nisi', 'aliquip', 'ex', 'ea', 'commodo', 'consequat', 'duis', 'aute', 'irure', 'in', 'reprehenderit', 'voluptate', 'velit', 'esse', 'cillum', 'fugiat', 'nulla', 'pariatur', 'excepteur', 'sint', 'occaecat', 'cupidatat', 'non', 'proident', 'sunt', 'culpa', 'qui', 'officia', 'deserunt', 'mollit', 'anim', 'id', 'est', 'laborum'];
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const HTTP_CODES = [200, 201, 202, 204, 301, 302, 304, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504];
const ANIMALS = ['dog', 'cat', 'snake', 'bear', 'lion', 'cetacean', 'insect', 'crocodilia', 'cow', 'bird', 'fish', 'rabbit', 'horse'];
const DOGS = ['Labrador Retriever', 'German Shepherd', 'Golden Retriever', 'Bulldog', 'Beagle', 'Poodle', 'Jindo', 'Shiba Inu', 'Dachshund', 'Siberian Husky'];
const CATS = ['Abyssinian', 'Bengal', 'Birman', 'British Shorthair', 'Maine Coon', 'Persian', 'Ragdoll', 'Siamese', 'Sphynx', 'Russian Blue'];
const BIRDS = ['Sparrow', 'Robin', 'Eagle', 'Owl', 'Penguin', 'Parrot', 'Flamingo', 'Magpie', 'Heron', 'Swallow'];
const FRUITS = ['Apple', 'Banana', 'Cherry', 'Grape', 'Mango', 'Orange', 'Peach', 'Pear', 'Pineapple', 'Strawberry', 'Watermelon', 'Kiwi'];
const VEGETABLES = ['Carrot', 'Broccoli', 'Spinach', 'Potato', 'Tomato', 'Onion', 'Cabbage', 'Pepper', 'Cucumber', 'Lettuce', 'Garlic'];
const ELEMENTS = ['Hydrogen', 'Helium', 'Lithium', 'Carbon', 'Nitrogen', 'Oxygen', 'Neon', 'Sodium', 'Magnesium', 'Aluminium', 'Silicon', 'Iron', 'Copper', 'Silver', 'Gold', 'Uranium'];
const UNITS = ['meter (m)', 'second (s)', 'kilogram (kg)', 'ampere (A)', 'kelvin (K)', 'mole (mol)', 'candela (cd)', 'newton (N)', 'joule (J)', 'watt (W)', 'volt (V)', 'hertz (Hz)', 'pascal (Pa)'];
const GENRES = ['Rock', 'Pop', 'Jazz', 'Blues', 'Classical', 'Hip Hop', 'Electronic', 'Country', 'Reggae', 'Metal', 'Folk', 'Soul', 'Funk', 'Latin', 'K-Pop'];
const SONGS = ['Yesterday', 'Imagine', 'Bohemian Rhapsody', 'Hey Jude', 'Hotel California', 'Smells Like Teen Spirit', 'Billie Jean', 'Wonderwall', 'Hallelujah', 'Respect', 'Dancing Queen', 'Purple Rain'];
const VEHICLE_MAKERS = ['Toyota', 'Hyundai', 'Kia', 'Ford', 'Honda', 'BMW', 'Mercedes Benz', 'Volkswagen', 'Audi', 'Tesla', 'Volvo', 'Nissan', 'Chevrolet', 'Porsche'];
const VEHICLE_MODELS = ['Corolla', 'Sonata', 'Sportage', 'Focus', 'Civic', 'X5', 'E-Class', 'Golf', 'A4', 'Model 3', 'XC90', 'Leaf', 'Malibu', '911'];
const VEHICLE_TYPES = ['Sedan', 'SUV', 'Coupe', 'Convertible', 'Hatchback', 'Minivan', 'Wagon', 'Crew Cab Pickup', 'Cargo Van', 'Extended Cab Pickup'];
const FUELS = ['Gasoline', 'Diesel', 'Electric', 'Hybrid'];
const AIRLINES = [['Korean Air', 'KE'], ['Asiana Airlines', 'OZ'], ['Lufthansa', 'LH'], ['British Airways', 'BA'], ['Air France', 'AF'], ['Delta Air Lines', 'DL'], ['United Airlines', 'UA'], ['Emirates', 'EK'], ['Singapore Airlines', 'SQ'], ['Japan Airlines', 'JL']];
const AIRPORTS = [['Incheon International Airport', 'ICN'], ['Heathrow Airport', 'LHR'], ['Charles de Gaulle Airport', 'CDG'], ['Frankfurt Airport', 'FRA'], ['John F. Kennedy International Airport', 'JFK'], ['Los Angeles International Airport', 'LAX'], ['Haneda Airport', 'HND'], ['Dubai International Airport', 'DXB'], ['Changi Airport', 'SIN']];
const ZODIAC = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'];
const GENDERS = ['Female', 'Male', 'Non-binary', 'Agender', 'Genderfluid', 'Bigender', 'Two-spirit'];
const EMOJI = ['😀', '😂', '😍', '🤔', '😎', '👍', '🙏', '🎉', '🔥', '🚀', '❤️', '✨', '🍕', '🐶', '🌍'];
const CC_ISSUERS = [['visa', '4', 16], ['mastercard', '51', 16], ['amex', '34', 15], ['discover', '6011', 16], ['jcb', '35', 16]];
const GIT_MSG = ['fix: handle empty response body', 'feat: add OAuth 2.0 refresh', 'chore: bump dependencies', 'docs: update README', 'refactor: split request runner', 'test: cover digest auth', 'perf: cache resolved variables', 'style: format with prettier'];
const IMAGE_CATEGORIES = { Abstract: 'abstract', Animals: 'animals', Business: 'business', Cats: 'cats', City: 'city', Food: 'food', Nightlife: 'nightlife', Fashion: 'fashion', People: 'people', Nature: 'nature', Sports: 'sports', Technics: 'technics', Transport: 'transport' };

// ───────────────────────── composite helpers
const firstName = () => pick(FIRST);
const lastName = () => pick(LAST);
const domainWord = () => pick(DOMAIN_WORDS) + (Math.random() < 0.5 ? '' : `-${pick(LAST).toLowerCase()}`);
const domainName = () => `${domainWord()}.${pick(DOMAIN_SUF)}`;
const userName = () => `${firstName()}${pick(['.', '_', ''])}${lastName()}${Math.random() < 0.5 ? rnd(100) : ''}`;
const emailLocal = () => `${firstName()}${pick(['.', '_'])}${lastName()}${rnd(100)}`;
const city = () => (Math.random() < 0.5 ? `${pick(CITY_PRE)} ${pick(FIRST)}` : pick(LAST)) + pick(CITY_SUF);
const streetName = () => `${pick(Math.random() < 0.5 ? FIRST : LAST)} ${pick(STREET_SUF)}`;
const hex = (n) => chars(HEXCH, n);
const loremSentence = () => `${cap(words(LOREM, int(4, 10)))}.`;
const loremParagraph = () => Array.from({ length: int(3, 6) }, loremSentence).join(' ');
const dateToString = (ms) => new Date(ms).toString();
const DAY = 86400000;
const luhn = (prefix, len) => {
  let s = prefix + digits(len - prefix.length - 1);
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    let d = Number(s[s.length - 1 - i]);
    if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return s + ((10 - (sum % 10)) % 10);
};
const ibanChecksum = (country, bban) => {
  const rearranged = (bban + country + '00').toUpperCase().replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rem = 0;
  for (const ch of rearranged) rem = (rem * 10 + Number(ch)) % 97;
  return String(98 - rem).padStart(2, '0');
};
const IBAN_FORMATS = [['DE', () => digits(18)], ['FR', () => digits(10) + chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 11) + digits(2)], ['GB', () => chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 4) + digits(14)], ['NL', () => chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 4) + digits(10)], ['ES', () => digits(20)], ['IT', () => chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 1) + digits(22)]];
const iban = () => { const [cc, gen] = pick(IBAN_FORMATS); const bban = gen(); return cc + ibanChecksum(cc, bban) + bban; };
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ULID_CH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ulid = () => { let t = Date.now(); let s = ''; for (let i = 0; i < 10; i++) { s = ULID_CH[t % 32] + s; t = Math.floor(t / 32); } return s + chars(ULID_CH, 16); };
const image = (cat) => `https://loremflickr.com/640/480/${cat}?lock=${rnd(100000)}`;
const pad2 = (n) => String(n).padStart(2, '0');

// ───────────────────────── the list: [name, description, generator]
const DEFS = [
  // Common
  ['$guid', 'A v4 style GUID', uuid],
  ['$timestamp', 'The current UNIX timestamp in seconds', () => String(Math.floor(Date.now() / 1000))],
  ['$isoTimestamp', 'The current ISO timestamp at zero UTC', () => new Date().toISOString()],
  ['$randomUUID', 'A random 36-character UUID', uuid],
  // Text, numbers and colors
  ['$randomAlphaNumeric', 'A random alpha-numeric character', () => chars(ALNUM, 1)],
  ['$randomBoolean', 'A random boolean value', () => String(Math.random() < 0.5)],
  ['$randomInt', 'A random integer between 0 and 1000', () => String(int(0, 1000))],
  ['$randomColor', 'A random color', () => pick(COLORS)],
  ['$randomHexColor', 'A random hex value', () => `#${hex(6)}`],
  ['$randomAbbreviation', 'A random abbreviation', () => pick(ABBR)],
  // Internet and IP addresses
  ['$randomIP', 'A random IPv4 address', () => `${int(1, 254)}.${rnd(256)}.${rnd(256)}.${int(1, 254)}`],
  ['$randomIPV6', 'A random IPv6 address', () => Array.from({ length: 8 }, () => hex(4)).join(':')],
  ['$randomMACAddress', 'A random MAC address', () => Array.from({ length: 6 }, () => hex(2)).join(':')],
  ['$randomPassword', 'A random 15-character alpha-numeric password', () => chars(ALNUM + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 15)],
  ['$randomLocale', 'A random two-letter language code (ISO 639-1)', () => pick(LOCALES)],
  ['$randomUserAgent', 'A random user agent', () => pick(USER_AGENTS)],
  ['$randomProtocol', 'A random internet protocol', () => pick(['http', 'https'])],
  ['$randomSemver', 'A random semantic version number', () => `${rnd(10)}.${rnd(10)}.${rnd(10)}`],
  // Names
  ['$randomFirstName', 'A random first name', firstName],
  ['$randomLastName', 'A random last name', lastName],
  ['$randomFullName', 'A random first and last name', () => `${firstName()} ${lastName()}`],
  ['$randomNamePrefix', 'A random name prefix', () => pick(PREFIX)],
  ['$randomNameSuffix', 'A random name suffix', () => pick(SUFFIX)],
  // Profession
  ['$randomJobArea', 'A random job area', () => pick(JOB_AREA)],
  ['$randomJobDescriptor', 'A random job descriptor', () => pick(JOB_DESC)],
  ['$randomJobTitle', 'A random job title', () => `${pick(JOB_DESC)} ${pick(JOB_AREA)} ${pick(JOB_TYPE)}`],
  ['$randomJobType', 'A random job type', () => pick(JOB_TYPE)],
  // Phone, address and location
  ['$randomPhoneNumber', 'A random 10-digit phone number', () => `${digits(3)}-${digits(3)}-${digits(4)}`],
  ['$randomPhoneNumberExt', 'A random phone number with extension (12 digits)', () => `${digits(2)}-${digits(3)}-${digits(3)}-${digits(4)}`],
  ['$randomCity', 'A random city name', city],
  ['$randomStreetName', 'A random street name', streetName],
  ['$randomStreetAddress', 'A random street address', () => `${int(1, 9999)} ${streetName()}`],
  ['$randomCountry', 'A random country', () => pick(COUNTRIES)[0]],
  ['$randomCountryCode', 'A random two-letter country code (ISO 3166-1 alpha-2)', () => pick(COUNTRIES)[1]],
  ['$randomLatitude', 'A random latitude coordinate', () => (Math.random() * 180 - 90).toFixed(4)],
  ['$randomLongitude', 'A random longitude coordinate', () => (Math.random() * 360 - 180).toFixed(4)],
  // Images
  ['$randomAvatarImage', 'A random avatar image', () => `https://i.pravatar.cc/150?img=${int(1, 70)}`],
  ['$randomImageUrl', 'A URL of a random image', () => `https://picsum.photos/640/480?random=${rnd(100000)}`],
  ...Object.entries(IMAGE_CATEGORIES).map(([label, cat]) => [`$random${label}Image`, `A URL of a random ${cat} image`, () => image(cat)]),
  ['$randomImageDataUri', 'A random image data URI', () => `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" version="1.1" baseProfile="full" width="640" height="480"><rect width="100%" height="100%" fill="#${hex(6)}"/><text x="320" y="240" font-size="20" alignment-baseline="middle" text-anchor="middle" fill="white">640x480</text></svg>`)}`],
  // Finance
  ['$randomBankAccount', 'A random 8-digit bank account number', () => digits(8)],
  ['$randomBankAccountName', 'A random bank account name', () => pick(BANK_ACC_NAME)],
  ['$randomCreditCardMask', 'A random masked credit card number', () => digits(4)],
  ['$randomBankAccountBic', 'A random BIC (Bank Identifier Code)', () => chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 4) + pick(COUNTRIES)[1] + chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 2) + (Math.random() < 0.5 ? chars('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 3) : '')],
  ['$randomBankAccountIban', 'A random 15-31 character IBAN (valid checksum)', iban],
  ['$randomTransactionType', 'A random transaction type', () => pick(TX_TYPE)],
  ['$randomCurrencyCode', 'A random 3-letter currency code (ISO-4217)', () => pick(CURRENCIES)[0]],
  ['$randomCurrencyName', 'A random currency name', () => pick(CURRENCIES)[1]],
  ['$randomCurrencySymbol', 'A random currency symbol', () => pick(CURRENCIES)[2]],
  ['$randomBitcoin', 'A random bitcoin address', () => pick(['1', '3']) + chars(BASE58, int(25, 33))],
  // Business
  ['$randomCompanyName', 'A random company name', () => `${lastName()} ${pick(COMPANY_SUF)}`],
  ['$randomCompanySuffix', 'A random company suffix', () => pick(COMPANY_SUF)],
  ['$randomBs', 'A random phrase of business-speak', () => `${pick(BS_BUZZ)} ${pick(BS_ADJ)} ${pick(BS_NOUN)}`],
  ['$randomBsAdjective', 'A random business-speak adjective', () => pick(BS_ADJ)],
  ['$randomBsBuzz', 'A random business-speak buzzword', () => pick(BS_BUZZ)],
  ['$randomBsNoun', 'A random business-speak noun', () => pick(BS_NOUN)],
  // Catchphrases
  ['$randomCatchPhrase', 'A random catchphrase', () => `${pick(CP_ADJ)} ${pick(CP_DESC)} ${pick(CP_NOUN)}`],
  ['$randomCatchPhraseAdjective', 'A random catchphrase adjective', () => pick(CP_ADJ)],
  ['$randomCatchPhraseDescriptor', 'A random catchphrase descriptor', () => pick(CP_DESC)],
  ['$randomCatchPhraseNoun', 'Randomly generates a catchphrase noun', () => pick(CP_NOUN)],
  // Databases
  ['$randomDatabaseColumn', 'A random database column name', () => pick(DB_COLUMN)],
  ['$randomDatabaseType', 'A random database type', () => pick(DB_TYPE)],
  ['$randomDatabaseCollation', 'A random database collation', () => pick(DB_COLLATION)],
  ['$randomDatabaseEngine', 'A random database engine', () => pick(DB_ENGINE)],
  // Dates
  ['$randomDateFuture', 'A random future datetime', () => dateToString(Date.now() + int(1, 365) * DAY + rnd(DAY))],
  ['$randomDatePast', 'A random past datetime', () => dateToString(Date.now() - int(1, 365) * DAY - rnd(DAY))],
  ['$randomDateRecent', 'A random recent datetime', () => dateToString(Date.now() - rnd(DAY))],
  ['$randomWeekday', 'A random weekday', () => pick(WEEKDAYS)],
  ['$randomMonth', 'A random month', () => pick(MONTHS)],
  // Domains, emails and usernames
  ['$randomDomainName', 'A random domain name', domainName],
  ['$randomDomainSuffix', 'A random domain suffix', () => pick(DOMAIN_SUF)],
  ['$randomDomainWord', 'A random unqualified domain name', domainWord],
  ['$randomEmail', 'A random email address', () => `${emailLocal()}@${pick(FREE_MAIL)}`],
  ['$randomExampleEmail', 'A random email address from an "example" domain', () => `${emailLocal()}@${pick(['example.com', 'example.net', 'example.org'])}`],
  ['$randomUserName', 'A random username', userName],
  ['$randomUrl', 'A random URL', () => `${pick(['http', 'https'])}://${domainName()}`],
  // Files and directories
  ['$randomFileName', 'A random file name (includes uncommon extensions)', () => `${pick(BS_NOUN).replace(/[^a-z]/gi, '_').toLowerCase()}_${pick(NOUNS).replace(/\s/g, '_')}.${pick(MIME)[1]}`],
  ['$randomFileType', 'A random file type (includes uncommon file types)', () => pick(FILE_TYPES)],
  ['$randomFileExt', 'A random file extension (includes uncommon extensions)', () => pick(MIME)[1]],
  ['$randomCommonFileName', 'A random file name', () => `${pick(NOUNS).replace(/\s/g, '_')}_${pick(LOREM)}.${pick(COMMON_MIME)[1]}`],
  ['$randomCommonFileType', 'A random, common file type', () => pick(['application', 'audio', 'image', 'text', 'video'])],
  ['$randomCommonFileExt', 'A random, common file extension', () => pick(COMMON_MIME)[1]],
  ['$randomFilePath', 'A random file path', () => `${pick(DIRS)}/${pick(NOUNS).replace(/\s/g, '_')}.${pick(MIME)[1]}`],
  ['$randomDirectoryPath', 'A random directory path', () => pick(DIRS)],
  ['$randomMimeType', 'A random MIME type', () => pick(MIME)[0]],
  // Stores
  ['$randomPrice', 'A random price between 0.00 and 1000.00', () => (Math.random() * 1000).toFixed(2)],
  ['$randomProduct', 'A random product', () => pick(PRODUCTS)],
  ['$randomProductAdjective', 'A random product adjective', () => pick(PRODUCT_ADJ)],
  ['$randomProductMaterial', 'A random product material', () => pick(PRODUCT_MAT)],
  ['$randomProductName', 'A random product name', () => `${pick(PRODUCT_ADJ)} ${pick(PRODUCT_MAT)} ${pick(PRODUCTS)}`],
  ['$randomDepartment', 'A random commerce category', () => pick(DEPARTMENTS)],
  // Grammar
  ['$randomNoun', 'A random noun', () => pick(NOUNS)],
  ['$randomVerb', 'A random verb', () => pick(VERBS)],
  ['$randomIngverb', 'A random verb ending in -ing', () => pick(ING_VERBS)],
  ['$randomAdjective', 'A random adjective', () => pick(ADJECTIVES)],
  ['$randomWord', 'A random word', () => pick([...NOUNS, ...ADJECTIVES, ...VERBS, ...LOREM])],
  ['$randomWords', 'Some random words', () => words([...NOUNS, ...ADJECTIVES, ...LOREM], int(2, 5))],
  ['$randomPhrase', 'A random phrase', () => `If we ${pick(VERBS)} the ${pick(NOUNS)}, we can get to the ${pick(ADJECTIVES)} ${pick(NOUNS)} through the ${pick(ADJECTIVES)} ${pick(NOUNS)}!`],
  // Lorem ipsum
  ['$randomLoremWord', 'A random word of lorem ipsum text', () => pick(LOREM)],
  ['$randomLoremWords', 'Some random words of lorem ipsum text', () => words(LOREM, 3)],
  ['$randomLoremSentence', 'A random sentence of lorem ipsum text', loremSentence],
  ['$randomLoremSentences', 'A random 2 to 6 sentences of lorem ipsum text', () => Array.from({ length: int(2, 6) }, loremSentence).join(' ')],
  ['$randomLoremParagraph', 'A random paragraph of lorem ipsum text', loremParagraph],
  ['$randomLoremParagraphs', '3 random paragraphs of lorem ipsum text', () => Array.from({ length: 3 }, loremParagraph).join('\n \r')],
  ['$randomLoremText', 'A random amount of lorem ipsum text', () => (Math.random() < 0.5 ? loremSentence() : loremParagraph())],
  ['$randomLoremSlug', 'A random lorem ipsum URL slug', () => slugify(words(LOREM, 3))],
  ['$randomLoremLines', '1 to 5 random lines of lorem ipsum', () => Array.from({ length: int(1, 5) }, loremSentence).join('\n')],

  // ───── MyPostMaster extras (not in Postman; same naming style)
  ['$timestampMs', 'The current UNIX timestamp in milliseconds', () => String(Date.now())],
  ['$isoDate', 'The current date (YYYY-MM-DD, UTC)', () => new Date().toISOString().slice(0, 10)],
  ['$randomUlid', 'A random ULID (time-ordered, 26 characters)', ulid],
  ['$randomNanoId', 'A random 21-character URL-safe id', () => chars('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-', 21)],
  ['$randomDigit', 'A random digit 0-9', () => String(rnd(10))],
  ['$randomFloat', 'A random number between 0 and 1000 with 2 decimals', () => (Math.random() * 1000).toFixed(2)],
  ['$randomNumber', 'A random integer between 0 and 99999', () => String(rnd(100000))],
  ['$randomHexadecimal', 'A random 8-digit hexadecimal number', () => `0x${hex(8)}`],
  ['$randomAlpha', 'A random letter', () => chars('abcdefghijklmnopqrstuvwxyz', 1)],
  ['$randomString', 'A random 10-character alpha-numeric string', () => chars(ALNUM, 10)],
  ['$randomPin', 'A random 4-digit PIN', () => digits(4)],
  ['$randomEmoji', 'A random emoji', () => pick(EMOJI)],
  ['$randomIPV4', 'A random IPv4 address (alias of $randomIP)', () => `${int(1, 254)}.${rnd(256)}.${rnd(256)}.${int(1, 254)}`],
  ['$randomPort', 'A random TCP port number', () => String(int(1024, 65535))],
  ['$randomHttpMethod', 'A random HTTP method', () => pick(HTTP_METHODS)],
  ['$randomHttpStatusCode', 'A random HTTP status code', () => String(pick(HTTP_CODES))],
  ['$randomZipCode', 'A random 5-digit ZIP code', () => digits(5)],
  ['$randomState', 'A random US state', () => pick(STATES)[0]],
  ['$randomStateAbbr', 'A random US state abbreviation', () => pick(STATES)[1]],
  ['$randomCountryCodeAlpha3', 'A random three-letter country code (ISO 3166-1 alpha-3)', () => pick(COUNTRIES)[2]],
  ['$randomTimeZone', 'A random IANA time zone', () => pick(TIMEZONES)],
  ['$randomBuildingNumber', 'A random building number', () => String(int(1, 9999))],
  ['$randomSecondaryAddress', 'A random apartment or suite', () => `${pick(['Apt.', 'Suite'])} ${int(1, 999)}`],
  ['$randomFullAddress', 'A random full street address', () => `${int(1, 9999)} ${streetName()}, ${city()}, ${pick(STATES)[1]} ${digits(5)}`],
  ['$randomCreditCardNumber', 'A random credit card number (valid Luhn checksum)', () => { const [, p, l] = pick(CC_ISSUERS); return luhn(p, l); }],
  ['$randomCreditCardCVV', 'A random 3-digit card verification value', () => digits(3)],
  ['$randomCreditCardIssuer', 'A random credit card issuer', () => pick(CC_ISSUERS)[0]],
  ['$randomCreditCardExpiry', 'A random credit card expiry date (MM/YY)', () => `${pad2(int(1, 12))}/${pad2((new Date().getFullYear() + int(1, 6)) % 100)}`],
  ['$randomRoutingNumber', 'A random 9-digit bank routing number', () => digits(9)],
  ['$randomAmount', 'A random amount between 0.00 and 10000.00', () => (Math.random() * 10000).toFixed(2)],
  ['$randomEthereumAddress', 'A random Ethereum address', () => `0x${hex(40)}`],
  ['$randomLitecoinAddress', 'A random Litecoin address', () => pick(['L', 'M']) + chars(BASE58, 33)],
  ['$randomDate', 'A random ISO date (YYYY-MM-DD) within ±1 year', () => new Date(Date.now() + (rnd(730) - 365) * DAY).toISOString().slice(0, 10)],
  ['$randomTime', 'A random time (HH:MM:SS)', () => `${pad2(rnd(24))}:${pad2(rnd(60))}:${pad2(rnd(60))}`],
  ['$randomBirthdate', 'A random ISO birth date of an adult (18-80 years)', () => new Date(Date.now() - int(18 * 365, 80 * 365) * DAY).toISOString().slice(0, 10)],
  ['$randomYear', 'A random year between 1950 and 2050', () => String(int(1950, 2050))],
  ['$randomDateIsoFuture', 'A random future ISO timestamp', () => new Date(Date.now() + int(1, 365) * DAY).toISOString()],
  ['$randomDateIsoPast', 'A random past ISO timestamp', () => new Date(Date.now() - int(1, 365) * DAY).toISOString()],
  ['$randomSex', 'A random sex (female or male)', () => pick(['female', 'male'])],
  ['$randomGender', 'A random gender', () => pick(GENDERS)],
  ['$randomZodiacSign', 'A random zodiac sign', () => pick(ZODIAC)],
  ['$randomMusicGenre', 'A random music genre', () => pick(GENRES)],
  ['$randomSongName', 'A random song name', () => pick(SONGS)],
  ['$randomVehicle', 'A random vehicle (manufacturer and model)', () => `${pick(VEHICLE_MAKERS)} ${pick(VEHICLE_MODELS)}`],
  ['$randomVehicleManufacturer', 'A random vehicle manufacturer', () => pick(VEHICLE_MAKERS)],
  ['$randomVehicleModel', 'A random vehicle model', () => pick(VEHICLE_MODELS)],
  ['$randomVehicleType', 'A random vehicle type', () => pick(VEHICLE_TYPES)],
  ['$randomVehicleFuel', 'A random fuel type', () => pick(FUELS)],
  ['$randomVIN', 'A random 17-character vehicle identification number', () => chars('ABCDEFGHJKLMNPRSTUVWXYZ0123456789', 17)],
  ['$randomAnimalType', 'A random animal type', () => pick(ANIMALS)],
  ['$randomDog', 'A random dog breed', () => pick(DOGS)],
  ['$randomCat', 'A random cat breed', () => pick(CATS)],
  ['$randomBird', 'A random bird', () => pick(BIRDS)],
  ['$randomFruit', 'A random fruit', () => pick(FRUITS)],
  ['$randomVegetable', 'A random vegetable', () => pick(VEGETABLES)],
  ['$randomScienceElement', 'A random chemical element', () => pick(ELEMENTS)],
  ['$randomScienceUnit', 'A random SI unit', () => pick(UNITS)],
  ['$randomAirline', 'A random airline', () => pick(AIRLINES)[0]],
  ['$randomAirport', 'A random airport', () => pick(AIRPORTS)[0]],
  ['$randomAirportCode', 'A random IATA airport code', () => pick(AIRPORTS)[1]],
  ['$randomFlightNumber', 'A random flight number', () => `${pick(AIRLINES)[1]}${int(1, 9999)}`],
  ['$randomGitBranch', 'A random git branch name', () => `${pick(['feature', 'fix', 'chore', 'release'])}/${slugify(`${pick(ADJECTIVES)} ${pick(NOUNS)}`)}`],
  ['$randomGitCommitSha', 'A random 40-character git commit SHA', () => hex(40)],
  ['$randomGitShortSha', 'A random 7-character git commit SHA', () => hex(7)],
  ['$randomGitCommitMessage', 'A random git commit message', () => pick(GIT_MSG)],
  ['$randomCompanyDomain', 'A random company domain', () => `${pick(DOMAIN_WORDS)}.${pick(['com', 'io', 'co', 'net'])}`],
  ['$randomWebsite', 'A random https website URL', () => `https://www.${domainName()}`],
  ['$randomSafeEmail', 'A random email address at example.com', () => `${emailLocal()}@example.com`],
  ['$randomPhoneE164', 'A random phone number in E.164 format', () => `+${int(1, 82)}${digits(9)}`],
  ['$randomJSON', 'A small random JSON object', () => JSON.stringify({ id: int(1, 1000), name: `${firstName()} ${lastName()}`, active: Math.random() < 0.5 })],
  ['$randomBase64', 'A random 16-byte value in base64', () => btoaSafe(Array.from({ length: 16 }, () => String.fromCharCode(rnd(256))).join(''))],
  ['$randomMD5', 'A random 32-character hex string (MD5-like)', () => hex(32)],
  ['$randomSHA256', 'A random 64-character hex string (SHA-256-like)', () => hex(64)],
];

function btoaSafe(s) { return typeof btoa === 'function' ? btoa(s) : s; }

/** All dynamic variables: [{ name, description, example() }] (name includes the leading `$`). */
export const DYNAMIC_VARIABLES = DEFS.map(([name, description, fn]) => ({ name, description, example: fn }));
const BY_NAME = new Map(DEFS.map(([name, , fn]) => [name, fn]));

/** A fresh value for the dynamic variable `name` (with or without the `$`); undefined when unknown. */
export function dynamicValue(name) {
  const key = String(name).startsWith('$') ? String(name) : `$${name}`;
  const fn = BY_NAME.get(key);
  return fn ? fn() : undefined;
}

export function isDynamicVariable(name) {
  return BY_NAME.has(String(name).startsWith('$') ? String(name) : `$${name}`);
}
