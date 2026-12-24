// Shows the name from the address in the page.
const name = new URLSearchParams(location.search).get('name');
document.querySelector('#hello').innerHTML = name;
