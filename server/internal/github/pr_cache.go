package github

import (
	"container/list"
	"context"
	"sync"
	"sync/atomic"
	"time"
)

const (
	// detailTTL is how long a pull request's detail is served without a webhook evicting it.
	detailTTL = 60 * time.Second

	filesCacheEntries   = 64
	filesCacheBytes     = 64 << 20
	contentCacheEntries = 512
	contentCacheBytes   = 64 << 20
	detailCacheEntries  = 256
	detailCacheBytes    = 32 << 20
	commitsCacheEntries = 128
	commitsCacheBytes   = 8 << 20

	// fetchTimeout bounds one shared fetch from GitHub, which runs on behalf of every caller waiting for it.
	prewarmJobs = 2

	fetchTimeout = 90 * time.Second
)

type filesKey struct {
	repositoryID int64
	number       int
	headSHA      string
}

type contentKey struct {
	repositoryID int64
	commitSHA    string
	path         string
}

type commitKey struct {
	repositoryID int64
	sha          string
}

type detailKey struct {
	repositoryID int64
	number       int
}

// prCache holds what Sparrow has read from GitHub about pull requests, in memory and bounded:
// changed files and file contents never change for the same commit, and a pull request's detail
// lives until a webhook or its time to live ends it. Simultaneous reads of one key share a fetch.
type prCache struct {
	files    *lruCache[filesKey, *PullRequestFiles]
	contents *lruCache[contentKey, FileContent]
	details  *lruCache[detailKey, *PullRequestDetail]
	commits  *lruCache[filesKey, *PullRequestCommits]
	// commitFiles holds one commit's changes, which never change for the same commit.
	commitFiles *lruCache[commitKey, *PullRequestFiles]

	flights flightGroup
	// warming limits how many pre-warming reads run at once.
	warming chan struct{}
	// evictions counts evictions, so a detail fetched before one is not stored after it.
	evictions atomic.Int64
}

func newPRCache(now func() time.Time, jobs *sync.WaitGroup) *prCache {
	return &prCache{
		flights:     flightGroup{jobs: jobs},
		warming:     make(chan struct{}, prewarmJobs),
		files:       newLRUCache[filesKey, *PullRequestFiles](filesCacheEntries, filesCacheBytes, 0, now),
		contents:    newLRUCache[contentKey, FileContent](contentCacheEntries, contentCacheBytes, 0, now),
		details:     newLRUCache[detailKey, *PullRequestDetail](detailCacheEntries, detailCacheBytes, detailTTL, now),
		commits:     newLRUCache[filesKey, *PullRequestCommits](commitsCacheEntries, commitsCacheBytes, 0, now),
		commitFiles: newLRUCache[commitKey, *PullRequestFiles](filesCacheEntries, filesCacheBytes, 0, now),
	}
}

// evictPullRequest forgets a pull request's detail, so the next read goes to GitHub.
func (c *prCache) evictPullRequest(repositoryID int64, number int) {
	key := detailKey{repositoryID: repositoryID, number: number}
	c.evictions.Add(1)
	c.details.delete(key)
	c.flights.forget(key)
}

// lruCache is a concurrency-safe cache that drops its least recently used entries when it holds
// too many or too many bytes, and entries older than its time to live when that is set.
type lruCache[K comparable, V any] struct {
	mu         sync.Mutex
	maxEntries int
	maxBytes   int
	ttl        time.Duration
	now        func() time.Time

	bytes   int
	order   *list.List
	entries map[K]*list.Element
}

type lruEntry[K comparable, V any] struct {
	key     K
	value   V
	size    int
	expires time.Time
}

func newLRUCache[K comparable, V any](maxEntries, maxBytes int, ttl time.Duration, now func() time.Time) *lruCache[K, V] {
	return &lruCache[K, V]{maxEntries: maxEntries, maxBytes: maxBytes, ttl: ttl, now: now, order: list.New(), entries: map[K]*list.Element{}}
}

// get returns the cached value and marks it recently used. An expired entry is dropped.
func (c *lruCache[K, V]) get(key K) (V, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	element, ok := c.entries[key]
	if !ok {
		var zero V
		return zero, false
	}
	entry := element.Value.(*lruEntry[K, V])
	if c.ttl > 0 && !c.now().Before(entry.expires) {
		c.remove(element)
		var zero V
		return zero, false
	}
	c.order.MoveToFront(element)
	return entry.value, true
}

// put stores a value of the given size in bytes. A value larger than the whole byte budget is
// not stored.
func (c *lruCache[K, V]) put(key K, value V, size int) {
	if size > c.maxBytes {
		return
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if element, ok := c.entries[key]; ok {
		c.remove(element)
	}
	entry := &lruEntry[K, V]{key: key, value: value, size: size}
	if c.ttl > 0 {
		entry.expires = c.now().Add(c.ttl)
	}
	c.entries[key] = c.order.PushFront(entry)
	c.bytes += size

	for c.order.Len() > c.maxEntries || c.bytes > c.maxBytes {
		c.remove(c.order.Back())
	}
}

func (c *lruCache[K, V]) delete(key K) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if element, ok := c.entries[key]; ok {
		c.remove(element)
	}
}

// remove drops an element. The caller holds the lock.
func (c *lruCache[K, V]) remove(element *list.Element) {
	entry := c.order.Remove(element).(*lruEntry[K, V])
	delete(c.entries, entry.key)
	c.bytes -= entry.size
}

// flightGroup runs one fetch per key at a time: callers that arrive while one is running wait for
// its result. The fetch runs on its own context, so one caller giving up does not fail the rest.
type flightGroup struct {
	jobs    *sync.WaitGroup
	mu      sync.Mutex
	flights map[any]*flight
}

type flight struct {
	done  chan struct{}
	value any
	err   error
}

// do returns the result of fetch for key, running it unless a fetch for the key is under way.
// Each caller stops waiting when its own ctx ends.
func (g *flightGroup) do(ctx context.Context, key any, fetch func(ctx context.Context) (any, error)) (any, error) {
	g.mu.Lock()
	if g.flights == nil {
		g.flights = map[any]*flight{}
	}
	current, running := g.flights[key]
	if !running {
		current = &flight{done: make(chan struct{})}
		g.flights[key] = current

		background := context.WithoutCancel(ctx)
		g.jobs.Go(func() {
			fetchCtx, cancel := context.WithTimeout(background, fetchTimeout)
			defer cancel()
			current.value, current.err = fetch(fetchCtx)

			g.mu.Lock()
			if g.flights[key] == current {
				delete(g.flights, key)
			}
			g.mu.Unlock()
			close(current.done)
		})
	}
	g.mu.Unlock()

	select {
	case <-current.done:
		return current.value, current.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// forget stops new callers from joining the fetch under way for key, so they start a fresh one.
func (g *flightGroup) forget(key any) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.flights, key)
}

// coalesced is flightGroup.do with a typed result.
func coalesced[T any](ctx context.Context, g *flightGroup, key any, fetch func(ctx context.Context) (T, error)) (T, error) {
	value, err := g.do(ctx, key, func(ctx context.Context) (any, error) { return fetch(ctx) })
	if err != nil {
		var zero T
		return zero, err
	}
	return value.(T), nil
}
