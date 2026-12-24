<?php
// Keeps a picture under the name the visitor gave it.
move_uploaded_file($_FILES['picture']['tmp_name'], 'pictures/' . $_FILES['picture']['name']);
$state = unserialize($_COOKIE['state']);
$password = md5($_POST['password']);
header('Location: ' . $_GET['back']);
