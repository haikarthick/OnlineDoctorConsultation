-- 173: Learn - articles, vet-checked guides, how-tos, photo stories, videos and stories in ONE content system (WP-25,
-- docs/LEARN_PLAN.md, ledger docs/modules/blog-ledger.md). Owner decisions 2027-01-02: anyone signed in writes (no invitation),
-- an editor approves, a checked vet's own health post needs no second vet, the admin can publish anything (then it is labelled
-- "not reviewed by a vet"), every video lives on waytovet, every post is offered in all six languages (automatic translations are
-- labelled until a person checks them).
--   learn_categories / learn_topics: admin lists, labels per language (JSON {en,hi,kn,ml,ta,te}); a topic merged into another
--     keeps answering through merged_into.
--   learn_posts: one row per post per language. The working copy lives on the row; what readers see is live_revision_id (a post
--     being edited stays live as it was until the change is approved). translation_group ties the six languages together.
--   learn_post_revisions: a snapshot at every submit, publish, restore and explicit save.
--   learn_post_tags: species / breed / animal class / disease / state / topic, always from master data (ref_id as text, because
--     states are keyed by an integer code).
--   learn_capabilities: vet reviewer / editor / publisher, given by the admin. Writing needs no capability.
--   learn_contributors: the writer's terms acceptance, how they are credited, and whether the admin stopped their writing.
--   learn_redirects: every old address keeps working (301) after a slug change.
--   learn_saved / learn_votes / learn_post_views / learn_search_misses: reader actions; no reading history is stored.
--   learn_reports: "report a mistake or a problem", open to signed-out readers, with the grievance clocks.
--   learn_series: an ordered set of posts, by translation group so every language follows.
-- pg_trgm (partial and misspelt words) is installed when the host allows it; search works without it. Idempotent, never names
-- a schema. Mirrored at the end of docker/init.sql.
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm not available: Learn search uses full-text search only';
END $$;

CREATE TABLE IF NOT EXISTS learn_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(80) NOT NULL,
  parent_id UUID REFERENCES learn_categories(id) ON DELETE SET NULL,
  labels JSONB NOT NULL DEFAULT '{}',
  descriptions JSONB NOT NULL DEFAULT '{}',
  is_health BOOLEAN NOT NULL DEFAULT false,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  merged_into UUID REFERENCES learn_categories(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_learn_categories_slug ON learn_categories (slug);

CREATE TABLE IF NOT EXISTS learn_topics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(80) NOT NULL,
  labels JSONB NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  merged_into UUID REFERENCES learn_topics(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_learn_topics_slug ON learn_topics (slug);

CREATE TABLE IF NOT EXISTS learn_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  translation_group UUID NOT NULL DEFAULT gen_random_uuid(),
  language VARCHAR(5) NOT NULL CHECK (language IN ('en', 'hi', 'kn', 'ml', 'ta', 'te')),
  source_post_id UUID REFERENCES learn_posts(id) ON DELETE SET NULL,
  translation_state VARCHAR(12) NOT NULL DEFAULT 'original' CHECK (translation_state IN ('original', 'auto', 'checked', 'held')),
  translation_checked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  translation_checked_at TIMESTAMPTZ,
  post_type VARCHAR(16) NOT NULL DEFAULT 'article' CHECK (post_type IN ('article', 'guide', 'how_to', 'photo_story', 'video', 'story')),
  category_id UUID REFERENCES learn_categories(id) ON DELETE SET NULL,
  audience VARCHAR(16) NOT NULL DEFAULT 'everyone' CHECK (audience IN ('farmer', 'pet_parent', 'professional', 'everyone')),
  status VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'in_review', 'changes_requested', 'approved', 'scheduled', 'published', 'archived', 'unpublished', 'held')),
  title VARCHAR(120) NOT NULL DEFAULT '',
  summary VARCHAR(200) NOT NULL DEFAULT '',
  slug VARCHAR(120),
  slug_draft VARCHAR(120),
  cover_url TEXT,
  cover_alt VARCHAR(200),
  body JSONB NOT NULL DEFAULT '[]',
  sources JSONB NOT NULL DEFAULT '[]',
  live_revision_id UUID,
  has_pending_changes BOOLEAN NOT NULL DEFAULT false,
  is_health BOOLEAN NOT NULL DEFAULT false,
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  reviewed_revision INT,
  review_due_at DATE,
  submitted_at TIMESTAMPTZ,
  unreviewed_publish_by UUID REFERENCES users(id) ON DELETE SET NULL,
  unreviewed_publish_at TIMESTAMPTZ,
  -- who checked the version readers see now (set when it goes live; a later edit never moves it, BLG-052)
  live_reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  live_reviewed_at TIMESTAMPTZ,
  ai_assisted BOOLEAN NOT NULL DEFAULT false,
  scheduled_for TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  content_updated_at TIMESTAMPTZ,
  update_note VARCHAR(300),
  archived_at TIMESTAMPTZ,
  archive_reason VARCHAR(300),
  replaced_by UUID REFERENCES learn_posts(id) ON DELETE SET NULL,
  held_at TIMESTAMPTZ,
  held_reason VARCHAR(300),
  reading_minutes INT NOT NULL DEFAULT 1,
  revision INT NOT NULL DEFAULT 1,
  editing_by UUID REFERENCES users(id) ON DELETE SET NULL,
  editing_at TIMESTAMPTZ,
  helpful_yes INT NOT NULL DEFAULT 0,
  helpful_no INT NOT NULL DEFAULT 0,
  views_total INT NOT NULL DEFAULT 0,
  search_doc TSVECTOR,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_learn_posts_lang_slug ON learn_posts (language, slug) WHERE slug IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_learn_posts_group_lang ON learn_posts (translation_group, language);
CREATE INDEX IF NOT EXISTS idx_learn_posts_public ON learn_posts (status, language, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_learn_posts_category ON learn_posts (category_id);
CREATE INDEX IF NOT EXISTS idx_learn_posts_author ON learn_posts (author_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_learn_posts_search ON learn_posts USING GIN (search_doc);
CREATE INDEX IF NOT EXISTS idx_learn_posts_scheduled ON learn_posts (scheduled_for) WHERE status = 'scheduled';

CREATE TABLE IF NOT EXISTS learn_post_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES learn_posts(id) ON DELETE CASCADE,
  rev_no INT NOT NULL,
  kind VARCHAR(12) NOT NULL DEFAULT 'saved' CHECK (kind IN ('saved', 'submitted', 'published', 'restored', 'translated')),
  title VARCHAR(120) NOT NULL DEFAULT '',
  summary VARCHAR(200) NOT NULL DEFAULT '',
  slug VARCHAR(120),
  cover_url TEXT,
  cover_alt VARCHAR(200),
  body JSONB NOT NULL DEFAULT '[]',
  sources JSONB NOT NULL DEFAULT '[]',
  note VARCHAR(300),
  saved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_learn_revisions_post_rev ON learn_post_revisions (post_id, rev_no);

CREATE TABLE IF NOT EXISTS learn_post_tags (
  post_id UUID NOT NULL REFERENCES learn_posts(id) ON DELETE CASCADE,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('species', 'breed', 'animal_class', 'disease', 'state', 'topic')),
  ref_id VARCHAR(64) NOT NULL,
  PRIMARY KEY (post_id, kind, ref_id)
);
CREATE INDEX IF NOT EXISTS idx_learn_post_tags_ref ON learn_post_tags (kind, ref_id);

CREATE TABLE IF NOT EXISTS learn_review_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES learn_posts(id) ON DELETE CASCADE,
  rev_no INT,
  block_id VARCHAR(40),
  author_id UUID REFERENCES users(id) ON DELETE SET NULL,
  body VARCHAR(1000) NOT NULL,
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learn_review_comments_post ON learn_review_comments (post_id, created_at);

CREATE TABLE IF NOT EXISTS learn_capabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  capability VARCHAR(16) NOT NULL CHECK (capability IN ('vet_reviewer', 'editor', 'publisher')),
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  ended_by UUID REFERENCES users(id) ON DELETE SET NULL,
  end_reason VARCHAR(300)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_learn_capabilities_active ON learn_capabilities (user_id, capability) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS learn_contributors (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  terms_version VARCHAR(20),
  terms_accepted_at TIMESTAMPTZ,
  byline_mode VARCHAR(20) NOT NULL DEFAULT 'full_name' CHECK (byline_mode IN ('full_name', 'first_name_district', 'descriptor')),
  byline_descriptor VARCHAR(80),
  district VARCHAR(80),
  bio VARCHAR(400),
  author_page BOOLEAN NOT NULL DEFAULT false,
  writing_stopped_at TIMESTAMPTZ,
  writing_stopped_by UUID REFERENCES users(id) ON DELETE SET NULL,
  writing_stopped_reason VARCHAR(300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS learn_redirects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  language VARCHAR(5) NOT NULL,
  old_slug VARCHAR(120) NOT NULL,
  post_id UUID NOT NULL REFERENCES learn_posts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_learn_redirects_slug ON learn_redirects (language, old_slug);

CREATE TABLE IF NOT EXISTS learn_saved (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES learn_posts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS learn_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES learn_posts(id) ON DELETE CASCADE,
  device_key VARCHAR(64) NOT NULL,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  vote_day DATE NOT NULL DEFAULT CURRENT_DATE,
  helpful BOOLEAN NOT NULL,
  reason VARCHAR(20) CHECK (reason IS NULL OR reason IN ('unclear', 'wrong', 'outdated', 'not_my_animal')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_learn_votes_device_day ON learn_votes (post_id, device_key, vote_day);

CREATE TABLE IF NOT EXISTS learn_post_views (
  post_id UUID NOT NULL REFERENCES learn_posts(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  views INT NOT NULL DEFAULT 0,
  PRIMARY KEY (post_id, day)
);

CREATE TABLE IF NOT EXISTS learn_search_misses (
  query_norm VARCHAR(120) NOT NULL,
  language VARCHAR(5) NOT NULL,
  day DATE NOT NULL,
  searches INT NOT NULL DEFAULT 0,
  PRIMARY KEY (query_norm, language, day)
);

CREATE TABLE IF NOT EXISTS learn_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES learn_posts(id) ON DELETE CASCADE,
  reporter_id UUID REFERENCES users(id) ON DELETE SET NULL,
  contact VARCHAR(120),
  reason VARCHAR(20) NOT NULL CHECK (reason IN ('wrong_advice', 'copyright', 'consent', 'privacy', 'child', 'offensive', 'other')),
  details VARCHAR(1000),
  status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'in_progress', 'resolved')),
  acknowledge_by TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  resolve_by TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '15 days'),
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  outcome VARCHAR(500),
  handled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learn_reports_open ON learn_reports (status, created_at);

CREATE TABLE IF NOT EXISTS learn_series (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(80) NOT NULL,
  titles JSONB NOT NULL DEFAULT '{}',
  descriptions JSONB NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_learn_series_slug ON learn_series (slug);

CREATE TABLE IF NOT EXISTS learn_series_posts (
  series_id UUID NOT NULL REFERENCES learn_series(id) ON DELETE CASCADE,
  translation_group UUID NOT NULL,
  position INT NOT NULL,
  PRIMARY KEY (series_id, translation_group)
);

-- Partial and misspelt title search, only when pg_trgm is installed.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_learn_revisions_title_trgm ON learn_post_revisions USING GIN (title gin_trgm_ops)';
  END IF;
END $$;

-- Learn options (Admin > Learn). The switch itself is blog.enabled in Admin > Features (no row = on).
INSERT INTO system_settings (key, value, category, description) VALUES
  ('learn.videoMaxMinutes', '10', 'learn', 'Longest video a Learn post may upload, in minutes.'),
  ('learn.hubMinPosts', '3', 'learn', 'A category or animal page is listed and found by search engines only when it has at least this many published posts.'),
  ('learn.reReviewMonths', '12', 'learn', 'A health post is due for a fresh look by a vet after this many months.')
ON CONFLICT (key) DO NOTHING;

-- The launch categories (owner accepted the default list 2027-01-02). The admin renames, adds, reorders and merges them.
INSERT INTO learn_categories (slug, labels, is_health, sort_order) VALUES
  ('animal-health', '{"en":"Animal health","hi":"पशु स्वास्थ्य","kn":"ಪಶು ಆರೋಗ್ಯ","ml":"മൃഗാരോഗ്യം","ta":"கால்நடை நலம்","te":"పశు ఆరోగ్యం"}', true, 10),
  ('feeding-nutrition', '{"en":"Feeding and nutrition","hi":"आहार और पोषण","kn":"ಆಹಾರ ಮತ್ತು ಪೋಷಣೆ","ml":"തീറ്റയും പോഷണവും","ta":"தீவனம் மற்றும் ஊட்டச்சத்து","te":"దాణా మరియు పోషణ"}', true, 20),
  ('breeding-young-stock', '{"en":"Breeding and young stock","hi":"प्रजनन और बच्चे","kn":"ಸಂತಾನೋತ್ಪತ್ತಿ ಮತ್ತು ಮರಿಗಳು","ml":"പ്രജനനവും കുഞ്ഞുങ്ങളും","ta":"இனப்பெருக்கம் மற்றும் குட்டிகள்","te":"సంతానోత్పత్తి, పిల్లలు"}', true, 30),
  ('farm-business', '{"en":"Farm business and schemes","hi":"पशुपालन व्यवसाय और योजनाएँ","kn":"ಹೈನು ವ್ಯವಹಾರ ಮತ್ತು ಯೋಜನೆಗಳು","ml":"ഫാം ബിസിനസും പദ്ധതികളും","ta":"பண்ணை வணிகம் மற்றும் திட்டங்கள்","te":"ఫారం వ్యాపారం, పథకాలు"}', false, 40),
  ('pet-care', '{"en":"Pet care","hi":"पालतू जानवरों की देखभाल","kn":"ಸಾಕುಪ್ರಾಣಿ ಆರೈಕೆ","ml":"വളർത്തുമൃഗ പരിചരണം","ta":"செல்லப்பிராணி பராமரிப்பு","te":"పెంపుడు జంతువుల సంరక్షణ"}', false, 50),
  ('buying-selling', '{"en":"Buying and selling","hi":"खरीदना और बेचना","kn":"ಖರೀದಿ ಮತ್ತು ಮಾರಾಟ","ml":"വാങ്ങലും വിൽക്കലും","ta":"வாங்குதல் மற்றும் விற்றல்","te":"కొనడం, అమ్మడం"}', false, 60),
  ('stories', '{"en":"Stories","hi":"अनुभव की कहानियाँ","kn":"ಅನುಭವದ ಕಥೆಗಳು","ml":"അനുഭവ കഥകൾ","ta":"அனுபவக் கதைகள்","te":"అనుభవ కథలు"}', false, 70)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO learn_categories (slug, parent_id, labels, is_health, sort_order)
SELECT v.slug, p.id, v.labels::jsonb, v.is_health, v.sort_order
  FROM (VALUES
    ('vaccination', 'animal-health', '{"en":"Vaccination","hi":"टीकाकरण","kn":"ಲಸಿಕೆ","ml":"വാക്സിനേഷൻ","ta":"தடுப்பூசி","te":"టీకాలు"}', true, 11),
    ('diseases', 'animal-health', '{"en":"Diseases","hi":"रोग","kn":"ರೋಗಗಳು","ml":"രോഗങ്ങൾ","ta":"நோய்கள்","te":"వ్యాధులు"}', true, 12),
    ('first-aid', 'animal-health', '{"en":"First aid","hi":"प्राथमिक उपचार","kn":"ಪ್ರಥಮ ಚಿಕಿತ್ಸೆ","ml":"പ്രഥമ ശുശ്രൂഷ","ta":"முதலுதவி","te":"ప్రథమ చికిత్స"}', true, 13),
    ('parasites-deworming', 'animal-health', '{"en":"Parasites and deworming","hi":"परजीवी और कृमिनाशन","kn":"ಪರಾವಲಂಬಿಗಳು ಮತ್ತು ಜಂತುನಾಶಕ","ml":"പരാദങ്ങളും വിരമരുന്നും","ta":"ஒட்டுண்ணிகள் மற்றும் குடற்புழு நீக்கம்","te":"పరాన్నజీవులు, నట్టల నివారణ"}', true, 14),
    ('fodder', 'feeding-nutrition', '{"en":"Fodder and feed","hi":"चारा और दाना","kn":"ಮೇವು ಮತ್ತು ಆಹಾರ","ml":"തീറ്റപ്പുല്ലും തീറ്റയും","ta":"தீவனப் பயிர்கள் மற்றும் தீவனம்","te":"పశుగ్రాసం, దాణా"}', true, 21),
    ('young-stock-care', 'breeding-young-stock', '{"en":"Caring for young animals","hi":"बच्चों की देखभाल","kn":"ಮರಿಗಳ ಆರೈಕೆ","ml":"കുഞ്ഞുങ്ങളുടെ പരിചരണം","ta":"குட்டிகள் பராமரிப்பு","te":"పిల్లల సంరక్షణ"}', true, 31),
    ('pregnancy-birth', 'breeding-young-stock', '{"en":"Pregnancy and giving birth","hi":"गर्भ और ब्यांत","kn":"ಗರ್ಭ ಮತ್ತು ಹೆರಿಗೆ","ml":"ഗർഭവും പ്രസവവും","ta":"சினை மற்றும் ஈனுதல்","te":"చూడి, ఈత"}', true, 32),
    ('government-schemes', 'farm-business', '{"en":"Government schemes","hi":"सरकारी योजनाएँ","kn":"ಸರ್ಕಾರಿ ಯೋಜನೆಗಳು","ml":"സർക്കാർ പദ്ധതികൾ","ta":"அரசுத் திட்டங்கள்","te":"ప్రభుత్వ పథకాలు"}', false, 41),
    ('record-keeping', 'farm-business', '{"en":"Keeping records","hi":"रिकॉर्ड रखना","kn":"ದಾಖಲೆ ನಿರ್ವಹಣೆ","ml":"രേഖകൾ സൂക്ഷിക്കൽ","ta":"பதிவேடு பராமரிப்பு","te":"రికార్డుల నిర్వహణ"}', false, 42),
    ('grooming', 'pet-care', '{"en":"Grooming","hi":"साफ़-सफ़ाई और ग्रूमिंग","kn":"ಅಂದಗೊಳಿಸುವಿಕೆ","ml":"ഗ്രൂമിംഗ്","ta":"அழகுபடுத்துதல்","te":"గ్రూమింగ్"}', false, 51),
    ('training-behaviour', 'pet-care', '{"en":"Training and behaviour","hi":"प्रशिक्षण और व्यवहार","kn":"ತರಬೇತಿ ಮತ್ತು ವರ್ತನೆ","ml":"പരിശീലനവും പെരുമാറ്റവും","ta":"பயிற்சி மற்றும் நடத்தை","te":"శిక్షణ, ప్రవర్తన"}', false, 52)
  ) AS v(slug, parent_slug, labels, is_health, sort_order)
  JOIN learn_categories p ON p.slug = v.parent_slug
ON CONFLICT (slug) DO NOTHING;
