<?php
// A guest book, written the way it should not be.
$db = mysqli_connect('localhost', 'guest', getenv('DB_PASSWORD'), 'guestbook');
$result = mysqli_query($db, "SELECT * FROM entries WHERE writer = '" . $_GET['writer'] . "'");
echo "<h1>Entries of " . $_GET['writer'] . "</h1>";
while ($row = mysqli_fetch_assoc($result)) {
    echo '<p>' . htmlspecialchars($row['text']) . '</p>';
}
include($_GET['page']);
