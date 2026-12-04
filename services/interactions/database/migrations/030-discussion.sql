CREATE TABLE resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'article',
  path text UNIQUE NOT NULL,
  title text NOT NULL,
  open boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE resource_aliases (
  path text PRIMARY KEY,
  resource_id uuid NOT NULL REFERENCES resources ON DELETE CASCADE
);
CREATE INDEX aliases_resource ON resource_aliases(resource_id);
CREATE TABLE resource_stats (
  resource_id uuid PRIMARY KEY REFERENCES resources ON DELETE CASCADE,
  views bigint NOT NULL DEFAULT 0 CHECK (views>=0),
  likes bigint NOT NULL DEFAULT 0 CHECK (likes>=0),
  comments bigint NOT NULL DEFAULT 0 CHECK (comments>=0)
);
CREATE TABLE daily_stats (
  day date PRIMARY KEY,
  views bigint NOT NULL DEFAULT 0
);
CREATE TABLE resource_visits (
  resource_id uuid REFERENCES resources ON DELETE CASCADE,
  visit uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(resource_id,visit)
);
CREATE INDEX visits_age ON resource_visits(created_at);
CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES resources,
  user_id uuid NOT NULL REFERENCES users,
  parent_id uuid,
  body text NOT NULL CHECK (length(body)<=10000),
  status text NOT NULL CHECK (status IN ('published','pending','hidden','deleted')),
  pinned boolean NOT NULL DEFAULT false,
  likes integer NOT NULL DEFAULT 0 CHECK (likes>=0),
  notified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  UNIQUE(resource_id,id),
  FOREIGN KEY(resource_id,parent_id) REFERENCES comments(resource_id,id)
);
CREATE INDEX comments_page ON comments(resource_id,parent_id,pinned DESC,created_at DESC,id);
CREATE INDEX comments_popular ON comments(resource_id,parent_id,pinned DESC,likes DESC,created_at DESC,id);
CREATE INDEX comments_author ON comments(user_id,created_at DESC);
CREATE INDEX comments_status ON comments(status,created_at DESC);
CREATE TABLE comment_media (
  comment_id uuid REFERENCES comments ON DELETE CASCADE,
  media_id uuid REFERENCES media ON DELETE RESTRICT,
  position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 3),
  PRIMARY KEY(comment_id,media_id),
  UNIQUE(comment_id,position)
);
CREATE INDEX comment_media_ref ON comment_media(media_id);
CREATE TABLE reactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor text NOT NULL,
  kind text NOT NULL DEFAULT 'like',
  resource_id uuid REFERENCES resources ON DELETE CASCADE,
  comment_id uuid REFERENCES comments ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(resource_id,comment_id)=1),
  UNIQUE(resource_id,actor,kind),
  UNIQUE(comment_id,actor,kind)
);
